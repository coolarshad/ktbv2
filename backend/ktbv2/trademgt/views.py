from django.shortcuts import render
from django.http import HttpResponse
from rest_framework.response import Response
from rest_framework import status
from django.db import transaction
from rest_framework.views import APIView
from django.db.models import Q
from rest_framework import viewsets
from .models import *
from .serializers import *
from django_filters.rest_framework import DjangoFilterBackend
from .filters import *
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.decorators import action
import pandas as pd
from datetime import date
from django.conf import settings
from accounts.models import CustomUser
from .utils.email_service import send_async_email
from notifications.services import NotificationService
from accounts.mixins import get_authorized_queryset, HierarchicalSecurityMixin
from accounts.permissions import can_user_delete_approved, can_user_delete_system_record
from rest_framework.pagination import PageNumberPagination

class TradeMgtPagination(PageNumberPagination):
    page_size = 15
    page_size_query_param = 'page_size'
    max_page_size = 100

    def paginate_queryset(self, queryset, request, view=None):
        if 'page' not in request.query_params:
            return None
        return super().paginate_queryset(queryset, request, view)

BATCH_SIZE = getattr(settings, 'TRADE_PRODUCT_BATCH_SIZE', 100)

logger = logging.getLogger(__name__)


def negate_trade_type(trade_type):
    if trade_type.lower() == 'purchase':
        return 'Sales'
    elif trade_type.lower() == 'sales':
        return 'Purchase'
    else:
        return 'Unknown'
    
from django.core.cache import cache

def get_serializer_context_cache(request):
    cache_key = "master_serializer_context_data"
    cached_data = cache.get(cache_key)
    if not cached_data:
        cached_data = {
            'companies': {str(c.id): CompanySerializer(c).data for c in Company.objects.all()},
            'kycs': {str(k.id): KycSerializer(k).data for k in Kyc.objects.prefetch_related('bank_details', 'documents', 'notified_users').all()},
            'banks': {str(b.id): BankSerializer(b).data for b in Bank.objects.all()},
            'currencies': {str(cu.id): CurrencySerializer(cu).data for cu in Currency.objects.all()},
            'payment_terms': {str(pt.id): PaymentTermSerializer(pt).data for pt in PaymentTerm.objects.all()},
            'product_names': {str(pn.id): ProductNameSerializer(pn).data for pn in ProductName.objects.all()},
            'packings': {str(p.id): PackingSerializer(p).data for p in Packing.objects.all()},
            'shipment_sizes': {str(ss.id): ShipmentSizeSerializer(ss).data for ss in ShipmentSize.objects.all()},
        }
        cache.set(cache_key, cached_data, 30)  # 30-second TTL
    
    return {
        'request': request,
        **cached_data
    }
    
def is_na(value):
    return str(value or '').replace('\xa0', ' ').strip().lower() == 'na'


def validate_trade_product_files(products):
    """Specs is mandatory for every product; LOI is mandatory unless product_name_for_client is NA."""
    errors = []
    for index, product in enumerate(products, start=1):
        if not product.get('specs'):
            errors.append(f"Product {index}: Specs is required.")
        if not is_na(product.get('product_name_for_client')) and not product.get('loi'):
            errors.append(f"Product {index}: LOI is required.")
    if errors:
        return Response({'error': ' '.join(errors)}, status=status.HTTP_400_BAD_REQUEST)
    return None


actor = None
class TradeView(APIView):
    filter_backends = [DjangoFilterBackend]
    filterset_class = TradeFilter

    def get(self, request, *args, **kwargs):
        trade_id = kwargs.get('pk')  # URL parameter for trade ID
        
        if trade_id:  # If `pk` is provided, retrieve a specific trade
            try:
                trade = Trade.objects.get(id=trade_id)
            except Trade.DoesNotExist:
                return Response({'detail': 'Trade not found.'}, status=status.HTTP_404_NOT_FOUND)

            trade_serializer = TradeSerializer(trade)
            trade_products = TradeProduct.objects.filter(trade=trade)
            trade_extra_costs = TradeExtraCost.objects.filter(trade=trade)

            trade_products_serializer = TradeProductSerializer(trade_products, many=True)
            trade_extra_costs_serializer = TradeExtraCostSerializer(trade_extra_costs, many=True)

            response_data = trade_serializer.data

            # Check downstream constraints for total_contract_qty editing
            has_pre_sp = PreSalePurchase.objects.filter(trn=trade).exists()
            has_sp = SalesPurchase.objects.filter(trn=trade).exists()

            products_data = list(trade_products_serializer.data)
            for prod in products_data:
                clean_code = (prod.get('product_code') or '').replace('\xa0', ' ').strip()
                other_trades = TradeProduct.objects.filter(
                    product_code=clean_code,
                    trade__trade_type=trade.trade_type
                ).exclude(trade=trade).exclude(trade__trade_category__icontains='cancel').select_related('trade')

                if has_pre_sp:
                    prod['can_edit_total_contract_qty'] = False
                    prod['contract_qty_lock_reason'] = "Cannot update Total Contract Qty: A Pre-Sale/Purchase record already exists for this trade."
                elif has_sp:
                    prod['can_edit_total_contract_qty'] = False
                    prod['contract_qty_lock_reason'] = "Cannot update Total Contract Qty: A Sales/Purchase record already exists for this trade."
                elif other_trades.exists():
                    other_trns = ", ".join(list(other_trades.values_list('trade__trn', flat=True).distinct()[:3]))
                    prod['can_edit_total_contract_qty'] = False
                    prod['contract_qty_lock_reason'] = f"Cannot update Total Contract Qty: Another trade ({other_trns}) already exists for this product code."
                else:
                    prod['can_edit_total_contract_qty'] = True
                    prod['contract_qty_lock_reason'] = ""

            response_data['tradeProducts'] = products_data
            response_data['tradeExtraCosts'] = trade_extra_costs_serializer.data

            return Response(response_data)

        else:  # If `pk` is not provided, list all trades
            queryset = get_authorized_queryset(request, Trade.objects.all()).prefetch_related('trade_products', 'trade_extra_costs')

            # exclude_cancelled=true is handled by TradeFilter (cancelled trades act as deleted for later stages)
            
            exclude_presalepurchase = request.query_params.get('exclude_presalepurchase')
            if exclude_presalepurchase == 'true':
                exclude_qs = PreSalePurchase.objects.all()
                current_presalepurchase_id = request.query_params.get('current_presalepurchase_id')
                if current_presalepurchase_id and current_presalepurchase_id not in ['undefined', 'null', '']:
                    exclude_qs = exclude_qs.exclude(id=current_presalepurchase_id)
                excluded_trn_ids = exclude_qs.values_list('trn_id', flat=True)
                queryset = queryset.exclude(id__in=excluded_trn_ids)

            exclude_prepayment = request.query_params.get('exclude_prepayment')
            if exclude_prepayment == 'true':
                exclude_qs = PrePayment.objects.all()
                current_prepayment_id = request.query_params.get('current_prepayment_id')
                if current_prepayment_id and current_prepayment_id not in ['undefined', 'null', '']:
                    exclude_qs = exclude_qs.exclude(id=current_prepayment_id)
                excluded_trn_ids = exclude_qs.values_list('trn_id', flat=True)
                queryset = queryset.exclude(id__in=excluded_trn_ids)

            exclude_salespurchase = request.query_params.get('exclude_salespurchase')
            if exclude_salespurchase == 'true':
                exclude_qs = SalesPurchase.objects.all()
                current_salespurchase_id = request.query_params.get('current_salespurchase_id')
                if current_salespurchase_id and current_salespurchase_id not in ['undefined', 'null', '']:
                    exclude_qs = exclude_qs.exclude(id=current_salespurchase_id)
                excluded_trn_ids = exclude_qs.values_list('trn_id', flat=True)
                queryset = queryset.exclude(id__in=excluded_trn_ids)

            filterset = TradeFilter(request.GET, queryset=queryset)

            if not filterset.is_valid():
                return Response(filterset.errors, status=status.HTTP_400_BAD_REQUEST)

            context = get_serializer_context_cache(request)
            if 'page' in request.query_params:
                paginator = TradeMgtPagination()
                page = paginator.paginate_queryset(filterset.qs, request)
                serializer = TradeSerializer(page, many=True, context=context)
                return paginator.get_paginated_response(serializer.data)
            
            serializer = TradeSerializer(filterset.qs, many=True, context=context)
            return Response(serializer.data)

    def post(self, request, *args, **kwargs):
        data = request.data

        # A trade can only be cancelled after it is created (by editing its category)
        if is_cancel_category(data.get('trade_category')):
            return Response({'error': 'A new trade cannot be created as cancelled.'}, status=status.HTTP_400_BAD_REQUEST)
        # Prepare trade data separately
        # import pdb;pdb.set_trace()
        
        trade_data = {
            'company': data.get('company'),
            'trd': data.get('trd'),
            'trn': data.get('trn'),
            'trade_type': data.get('trade_type'),
            'trade_category': data.get('trade_category'),
            'country_of_origin': data.get('country_of_origin'),
            'customer_company_name': data.get('customer_company_name'),
            'address': data.get('address'),
            'currency_selection': data.get('currency_selection'),
            'exchange_rate': data.get('exchange_rate'),
            'commission_agent': data.get('commission_agent'),
            'contract_value': data.get('contract_value'),
            'payment_term': data.get('payment_term'),
            'advance_value_to_receive': data.get('advance_value_to_receive'),
            'commission_value': data.get('commission_value'),
            'logistic_provider': data.get('logistic_provider'),
            'estimated_logistic_cost': data.get('estimated_logistic_cost'),
            'logistic_cost_tolerence': data.get('logistic_cost_tolerence'),
            # 'logistic_cost_remarks': data.get('logistic_cost_remarks'),
            'bank_name_address': data.get('bank_name_address'),
            'account_number': data.get('account_number'),
            'swift_code': data.get('swift_code'),
            'incoterm': data.get('incoterm'),
            'pod': data.get('pod'),
            'pol': data.get('pol'),
            'eta': data.get('eta'),
            'etd': data.get('etd'),
            'remarks': data.get('remarks'),
            'trader_name': data.get('trader_name'),
            'insurance_policy_number': data.get('insurance_policy_number'),
           
            'shipper_in_bl': data.get('shipper_in_bl'),
            'consignee_in_bl': data.get('consignee_in_bl'),
            'notify_party_in_bl': data.get('notify_party_in_bl'),
            
            # 'container_shipment_size': data.get('container_shipment_size'),
            'bl_fee': data.get('bl_fee'),
            'bl_fee_remarks': data.get('bl_fee_remarks'),
        }
        trade_products_data = []
        trade_extra_costs_data = []
        # related_trades_data = []

        notified_users = request.data.getlist('notifiedUsers[]') if hasattr(request.data, 'getlist') else request.data.get('notifiedUsers[]', [])
        if not isinstance(notified_users, list):
            notified_users = [notified_users] if notified_users else []
        notified_user_ids = list(map(int, notified_users))
        emails = list(CustomUser.objects.filter(id__in=notified_user_ids).values_list('email', flat=True))
        

        i = 0
        while f'tradeProducts[{i}].product_code' in data:
            loi_file = request.FILES.get(f'tradeProducts[{i}].loi')
            specs_file = request.FILES.get(f'tradeProducts[{i}].specs') or ""
            product_name_for_client = data.get(f'tradeProducts[{i}].product_name_for_client')
            if is_na(product_name_for_client):
                loi_file = ""
            elif not loi_file:
                loi_file = ""

            product_data = {
                # 'product_code_ref': data.get(f'tradeProducts[{i}].product_code_ref'),
                'product_code': data.get(f'tradeProducts[{i}].product_code'),
                'product_name': data.get(f'tradeProducts[{i}].product_name'),
                'product_name_for_client': product_name_for_client,
                'loi': loi_file,  # Handle binary data as needed
                'specs': specs_file,
                'hs_code': data.get(f'tradeProducts[{i}].hs_code'),
                'total_contract_qty': data.get(f'tradeProducts[{i}].total_contract_qty'),
                'total_contract_qty_unit': data.get(f'tradeProducts[{i}].total_contract_qty_unit'),
                'tolerance': data.get(f'tradeProducts[{i}].tolerance'),
                'contract_balance_qty': data.get(f'tradeProducts[{i}].contract_balance_qty'),
                'contract_balance_qty_unit': data.get(f'tradeProducts[{i}].contract_balance_qty_unit'),
                'trade_qty': data.get(f'tradeProducts[{i}].trade_qty'),
                'trade_qty_unit': data.get(f'tradeProducts[{i}].trade_qty_unit'),
                'selected_currency_rate': data.get(f'tradeProducts[{i}].selected_currency_rate'),
                'rate_in_usd': data.get(f'tradeProducts[{i}].rate_in_usd'),
                'markings_in_packaging': data.get(f'tradeProducts[{i}].markings_in_packaging'),
                'mode_of_packing': data.get(f'tradeProducts[{i}].mode_of_packing'),
                'rate_of_each_packing': data.get(f'tradeProducts[{i}].rate_of_each_packing'),
                'qty_of_packing': data.get(f'tradeProducts[{i}].qty_of_packing'),
                'total_packing_cost': data.get(f'tradeProducts[{i}].total_packing_cost'),
                'packaging_supplier': data.get(f'tradeProducts[{i}].packaging_supplier'),
                'product_value': data.get(f'tradeProducts[{i}].product_value'),
                'commission_rate': data.get(f'tradeProducts[{i}].commission_rate'),
                'total_commission': data.get(f'tradeProducts[{i}].total_commission'),
                'logistic': data.get(f'tradeProducts[{i}].logistic'),
                'logistic_remark': data.get(f'tradeProducts[{i}].logistic_remark'),
                # 'ref_type': data.get(f'tradeProducts[{i}].ref_type'),
                'ref_product_code': data.get(f'tradeProducts[{i}].ref_product_code'),
                'ref_trn': data.get(f'tradeProducts[{i}].ref_trn'),
                'container_shipment_size': data.get(f'tradeProducts[{i}].container_shipment_size'),
                
            }
            trade_products_data.append(product_data)
            i += 1

        j = 0
        while f'tradeExtraCosts[{j}].extra_cost' in data:
            try:
                ec_val = float(data.get(f'tradeExtraCosts[{j}].extra_cost'))
            except (ValueError, TypeError):
                ec_val = 0.0
                
            rem_val = data.get(f'tradeExtraCosts[{j}].extra_cost_remarks', '')
            if rem_val:
                rem_val = str(rem_val)[:100]

            cost_data = {
                'extra_cost': ec_val,
                'extra_cost_remarks': rem_val,
            }
            trade_extra_costs_data.append(cost_data)
            j += 1
        
        
        # Validate customer and suppliers KYC approval status
        def validate_kyc_approved(kyc_id, field_name_for_error, index=None):
            if not kyc_id or str(kyc_id).strip().lower() in ['', 'null', 'undefined', 'na']:
                return None
            try:
                kyc = Kyc.objects.get(id=int(kyc_id))
                if not (kyc.approve1 and kyc.approve2):
                    err_msg = "The selected KYC record is not approved (both Approve 1 and Approve 2 must be approved)."
                    if index is not None:
                        return Response(
                            {'error': f"Product at index {index + 1}: {err_msg}"},
                            status=status.HTTP_400_BAD_REQUEST
                        )
                    else:
                        return Response(
                            {field_name_for_error: [err_msg]},
                            status=status.HTTP_400_BAD_REQUEST
                        )
            except (Kyc.DoesNotExist, ValueError):
                err_msg = "Invalid KYC record selected."
                if index is not None:
                    return Response(
                        {'error': f"Product at index {index + 1}: {err_msg}"},
                        status=status.HTTP_400_BAD_REQUEST
                    )
                else:
                    return Response(
                        {field_name_for_error: [err_msg]},
                        status=status.HTTP_400_BAD_REQUEST
                    )
            return None

        files_res = validate_trade_product_files(trade_products_data)
        if files_res:
            return files_res

        kyc_res = validate_kyc_approved(trade_data.get('customer_company_name'), 'customer_company_name')
        if kyc_res:
            return kyc_res

        for idx, prod in enumerate(trade_products_data):
            supplier_res = validate_kyc_approved(prod.get('packaging_supplier'), 'packaging_supplier', index=idx)
            if supplier_res:
                return supplier_res

        with transaction.atomic():
            # If TRN is missing or already exists (e.g. concurrent creation or stale submission),
            # dynamically allocate the next available unique TRN for this company
            submitted_trn = trade_data.get('trn')
            if not submitted_trn or Trade.objects.filter(trn__iexact=submitted_trn).exists():
                try:
                    company_obj = Company.objects.select_for_update().get(id=data.get('company'))
                    trade_data['trn'] = company_obj.get_next_counter()
                except (Company.DoesNotExist, ValueError):
                    pass

            trade_serializer = TradeSerializer(data=trade_data)
            if trade_serializer.is_valid():
                trade = trade_serializer.save(created_by=request.user)
                body=f"Trade created {trade.trn}"
                subject="KTB Notification"
            else:
                return Response(trade_serializer.errors, status=status.HTTP_400_BAD_REQUEST)
            
            if trade_products_data:
                try:
                    created_products = []
                    # Process in batches
                    for i in range(0, len(trade_products_data), BATCH_SIZE):
                        batch = trade_products_data[i:i + BATCH_SIZE]
                        for item in batch:
                            trade_product = TradeProduct(**item, trade=trade)
                            trade_product.save()
                            created_products.append(trade_product)
                    # Update TradeProductTrace and TradePending for each product
                    for product in created_products:
                        # product.create_trade_pending()
                        pass
                        try:
                            pass
                        except Exception as e:
                            print("Error in craeting Trade Pending :",str(e))

                except Exception as e:
                    transaction.set_rollback(True)
                    return Response({'error': f"Trade Products: {str(e)}"}, status=status.HTTP_400_BAD_REQUEST)
                
            if trade_extra_costs_data:
                try:
                    trade_extra_costs = [TradeExtraCost(**item, trade=trade) for item in trade_extra_costs_data]
                    TradeExtraCost.objects.bulk_create(trade_extra_costs)
                except Exception as e:
                    transaction.set_rollback(True)
                    return Response({'error': f"Trade Extra Costs: {str(e)}"}, status=status.HTTP_400_BAD_REQUEST)
            
            try:
                company = Company.objects.get(id=data.get('company'))
                company.save_counter(trade.trn)
                
                
                # Notify explicitly assigned users
                if notified_user_ids:

                    trade.notified_users.add(*notified_user_ids)

                custom_msg = request.data.get('notification_message')
                NotificationService.notify_users_explicit(
                    # actor=request.user, 
                    actor=actor,
                    notified_user_ids=notified_user_ids,
                    verb=f"Trade Created for {trade.trn}", 
                    message=custom_msg if custom_msg else f"You have been assigned to Trade {trade.trn} by {request.user.name if hasattr(request.user, 'name') else 'User'}",
                    target_url=f"/trade-form/{trade.id}"
                )
                
                # Also fire a general broadcast
                NotificationService.notify_all_general(
                    # actor=request.user,
                    actor=actor,
                    verb=f"New Trade for {trade.trn}",
                    message=f"Trade {trade.trn} was created.",
                    target_url=f"/trade-form/{trade.id}"
                )
            except Company.DoesNotExist:
                return Response({'error': 'Company not found.'}, status=status.HTTP_400_BAD_REQUEST)
            
            
        return Response(trade_serializer.data, status=status.HTTP_201_CREATED)

    TRADE_DELETE_PERMS = ['delete_trade', 'delete_trade_approval', 'delete_trade_approved', 'delete_trade_form', 'delete_trade_form_approved', 'delete_trade_review']

    def cancel_trade(self, request, trade, new_category):
        """
        Cancel a trade (category 'Sales Cancel' / 'Purchase Cancel').
        Same rules and effects as deleting the trade, but the trade record is kept.
        Only the trade category is changed; other submitted edits are not applied.
        """
        expected_category = f"{trade.trade_type} Cancel"
        if new_category != expected_category:
            return Response({'error': f"Invalid category for {trade.trade_type}."}, status=status.HTTP_400_BAD_REQUEST)

        # Same permission as delete
        user = request.user
        if trade.reviewed or trade.approved:
            if not can_user_delete_approved(user, self.TRADE_DELETE_PERMS):
                return Response(
                    {'error': 'Only Superuser or Manager2 with delete permission can cancel reviewed or approved trades.'},
                    status=status.HTTP_403_FORBIDDEN
                )
        elif not (user.is_superuser or user.permissions.filter(code__in=self.TRADE_DELETE_PERMS).exists()):
            return Response({'error': 'You do not have permission to cancel this trade.'}, status=status.HTTP_403_FORBIDDEN)

        notified_users = request.data.getlist('notifiedUsers[]') if hasattr(request.data, 'getlist') else request.data.get('notifiedUsers[]', [])
        if not isinstance(notified_users, list):
            notified_users = [notified_users] if notified_users else []
        notified_user_ids = list(map(int, notified_users))

        with transaction.atomic():
            # Lock the trade so it cannot be cancelled twice or used downstream meanwhile
            trade = Trade.objects.select_for_update().get(pk=trade.pk)
            if trade.is_cancelled:
                return Response({'error': 'This trade is already cancelled.'}, status=status.HTTP_400_BAD_REQUEST)

            # Same checks as delete
            if PreSalePurchase.objects.filter(trn=trade).exists():
                return Response({'error': 'Cannot cancel this trade because it has associated Pre-Sale/Purchase records.'}, status=status.HTTP_400_BAD_REQUEST)
            if PrePayment.objects.filter(trn=trade).exists():
                return Response({'error': 'Cannot cancel this trade because it has associated Pre-Payment records.'}, status=status.HTTP_400_BAD_REQUEST)
            if SalesPurchase.objects.filter(trn=trade).exists():
                return Response({'error': 'Cannot cancel this trade because it has associated Sales/Purchase records.'}, status=status.HTTP_400_BAD_REQUEST)

            trade_products = list(TradeProduct.objects.filter(trade=trade))

            # Return each product's trade qty to the contract balance (same as delete)
            for product in trade_products:
                try:
                    trace = TradeProductTrace.objects.get(
                        product_code=product.product_code,
                        trade_type=trade.trade_type
                    )
                    trace.contract_balance_qty += product.trade_qty
                    trace.save()
                except Exception as e:
                    pass

            # Remove its pending rows (delete removes them through cascade)
            TradePending.objects.filter(trn=trade).delete()

            trade.trade_category = new_category
            trade.save(update_fields=['trade_category'])

            # Recalculate product references now that this trade is excluded
            for product in trade_products:
                recalculate_trade_product_ref(product.product_code)
                recalculate_trade_product_ref(product.ref_product_code)

            if notified_user_ids:
                trade.notified_users.add(*notified_user_ids)

            custom_msg = request.data.get('notification_message')
            NotificationService.notify_users_explicit(
                actor=actor,
                notified_user_ids=notified_user_ids,
                verb=f"Trade Cancelled for {trade.trn}",
                message=custom_msg if custom_msg else f"Trade {trade.trn} has been cancelled by {request.user.name if hasattr(request.user, 'name') else 'User'}",
                target_url=f"/trade-form/{trade.id}"
            )
            NotificationService.notify_all_general(
                actor=actor,
                verb=f"Trade Cancelled for {trade.trn}",
                message=f"Trade {trade.trn} was cancelled.",
                target_url=f"/trade-form/{trade.id}"
            )

        return Response(TradeSerializer(trade).data, status=status.HTTP_200_OK)

    def put(self, request, *args, **kwargs):
        pk = kwargs.get('pk')
        data = request.data

        try:
            trade = Trade.objects.get(pk=pk)
        except Trade.DoesNotExist:
            return Response({'error': 'Trade not found'}, status=status.HTTP_404_NOT_FOUND)

        # A cancelled trade is final: it cannot be edited or un-cancelled
        if trade.is_cancelled:
            return Response({'error': 'This trade is cancelled and cannot be edited.'}, status=status.HTTP_400_BAD_REQUEST)

        # Changing the category to Sales Cancel / Purchase Cancel cancels the trade
        if is_cancel_category(data.get('trade_category')):
            return self.cancel_trade(request, trade, data.get('trade_category'))
        

        # Prepare trade data separately
        trade_data = {
            'company': data.get('company'),
            'trd': data.get('trd'),
            'trn': data.get('trn'),
            'trade_type': data.get('trade_type'),
            'trade_category': data.get('trade_category'),
            'country_of_origin': data.get('country_of_origin'),
            'customer_company_name': data.get('customer_company_name'),
            'address': data.get('address'),
           
            
            'currency_selection': data.get('currency_selection'),
            'exchange_rate': data.get('exchange_rate'),
          
            'commission_agent': data.get('commission_agent'),
            'contract_value': data.get('contract_value'),
            'payment_term': data.get('payment_term'),
            'advance_value_to_receive': data.get('advance_value_to_receive'),
           
            'commission_value': data.get('commission_value'),
            'logistic_provider': data.get('logistic_provider'),
            'estimated_logistic_cost': data.get('estimated_logistic_cost'),
            'logistic_cost_tolerence': data.get('logistic_cost_tolerence'),
            # 'logistic_cost_remarks': data.get('logistic_cost_remarks'),
            'bank_name_address': data.get('bank_name_address'),
            'account_number': data.get('account_number'),
            'swift_code': data.get('swift_code'),
            'incoterm': data.get('incoterm'),
            'pod': data.get('pod'),
            'pol': data.get('pol'),
            'eta': data.get('eta'),
            'etd': data.get('etd'),
            'remarks': data.get('remarks'),
            'trader_name': data.get('trader_name'),
            'insurance_policy_number': data.get('insurance_policy_number'),
           
            'shipper_in_bl': data.get('shipper_in_bl'),
            'consignee_in_bl': data.get('consignee_in_bl'),
            'notify_party_in_bl': data.get('notify_party_in_bl'),
           
            # 'container_shipment_size': data.get('container_shipment_size'),
            'bl_fee': data.get('bl_fee'),
            'bl_fee_remarks': data.get('bl_fee_remarks'),
        }

        trade_products_data = []
        trade_extra_costs_data = []
        # related_trades_data = []
        
        notified_users = request.data.getlist('notifiedUsers[]') if hasattr(request.data, 'getlist') else request.data.get('notifiedUsers[]', [])
        if not isinstance(notified_users, list):
            notified_users = [notified_users] if notified_users else []
        notified_user_ids = list(map(int, notified_users))
        emails = list(CustomUser.objects.filter(id__in=notified_user_ids).values_list('email', flat=True))

        i = 0
        while f'tradeProducts[{i}].product_code' in data:
            loi_file = request.FILES.get(f'tradeProducts[{i}].loi')
            specs_file = request.FILES.get(f'tradeProducts[{i}].specs')
            product_name_for_client=data.get(f'tradeProducts[{i}].product_name_for_client')
            
            existing_trade_product = None
            if not loi_file or not specs_file:
                # Match by id first so files survive a product_code change; fall back to
                # product_code because ids change on every update (rows are recreated).
                existing_products = TradeProduct.objects.filter(trade=trade)
                product_id = str(data.get(f'tradeProducts[{i}].id') or '')
                if product_id.isdigit():
                    existing_trade_product = existing_products.filter(id=int(product_id)).first()
                if not existing_trade_product:
                    existing_trade_product = existing_products.filter(product_code=data.get(f'tradeProducts[{i}].product_code')).first()

            # If no new LOI file is provided, use the existing file
            if not loi_file:
                if existing_trade_product and existing_trade_product.loi:
                    loi_file = existing_trade_product.loi  # retain existing file
                else:
                    loi_file = ""

            # If no new Specs file is provided, use the existing file
            if not specs_file:
                if existing_trade_product and existing_trade_product.specs:
                    specs_file = existing_trade_product.specs  # retain existing file
                else:
                    specs_file = ""

            if is_na(product_name_for_client):
                loi_file = ""

            product_data = {
                # 'product_code_ref': data.get(f'tradeProducts[{i}].product_code_ref'),
                'product_code': data.get(f'tradeProducts[{i}].product_code'),
                'product_name': data.get(f'tradeProducts[{i}].product_name'),
                'product_name_for_client': product_name_for_client,
                'loi': loi_file,  # Handle binary data as needed
                'specs': specs_file,
                'hs_code': data.get(f'tradeProducts[{i}].hs_code'),
                'total_contract_qty': data.get(f'tradeProducts[{i}].total_contract_qty'),
                'total_contract_qty_unit': data.get(f'tradeProducts[{i}].total_contract_qty_unit'),
                'tolerance': data.get(f'tradeProducts[{i}].tolerance'),
                'contract_balance_qty': data.get(f'tradeProducts[{i}].contract_balance_qty'),
                'contract_balance_qty_unit': data.get(f'tradeProducts[{i}].contract_balance_qty_unit'),
                'trade_qty': data.get(f'tradeProducts[{i}].trade_qty'),
                'trade_qty_unit': data.get(f'tradeProducts[{i}].trade_qty_unit'),
                'selected_currency_rate': data.get(f'tradeProducts[{i}].selected_currency_rate'),
                'rate_in_usd': data.get(f'tradeProducts[{i}].rate_in_usd'),
                'markings_in_packaging': data.get(f'tradeProducts[{i}].markings_in_packaging'),
                'mode_of_packing': data.get(f'tradeProducts[{i}].mode_of_packing'),
                'rate_of_each_packing': data.get(f'tradeProducts[{i}].rate_of_each_packing'),
                'qty_of_packing': data.get(f'tradeProducts[{i}].qty_of_packing'),
                'total_packing_cost': data.get(f'tradeProducts[{i}].total_packing_cost'),
                'packaging_supplier': data.get(f'tradeProducts[{i}].packaging_supplier'),
                'product_value': data.get(f'tradeProducts[{i}].product_value'),
                'commission_rate': data.get(f'tradeProducts[{i}].commission_rate'),
                'total_commission': data.get(f'tradeProducts[{i}].total_commission'),
                'ref_product_code': data.get(f'tradeProducts[{i}].ref_product_code'),
                'ref_trn': data.get(f'tradeProducts[{i}].ref_trn'),
                'container_shipment_size': data.get(f'tradeProducts[{i}].container_shipment_size'),
                'logistic': data.get(f'tradeProducts[{i}].logistic'),
                'logistic_remark': data.get(f'tradeProducts[{i}].logistic_remark'),
            }
            trade_products_data.append(product_data)
            i += 1

        j = 0
        while f'tradeExtraCosts[{j}].extra_cost' in data:
            try:
                ec_val = float(data.get(f'tradeExtraCosts[{j}].extra_cost'))
            except (ValueError, TypeError):
                ec_val = 0.0
                
            rem_val = data.get(f'tradeExtraCosts[{j}].extra_cost_remarks', '')
            if rem_val:
                rem_val = str(rem_val)[:100]

            cost_data = {
                'extra_cost': ec_val,
                'extra_cost_remarks': rem_val,
            }
            trade_extra_costs_data.append(cost_data)
            j += 1
        
        # Validate customer and suppliers KYC approval status
        def validate_kyc_approved(kyc_id, field_name_for_error, index=None):
            if not kyc_id or str(kyc_id).strip().lower() in ['', 'null', 'undefined', 'na']:
                return None
            try:
                kyc = Kyc.objects.get(id=int(kyc_id))
                if not (kyc.approve1 and kyc.approve2):
                    err_msg = "The selected KYC record is not approved (both Approve 1 and Approve 2 must be approved)."
                    if index is not None:
                        return Response(
                            {'error': f"Product at index {index + 1}: {err_msg}"},
                            status=status.HTTP_400_BAD_REQUEST
                        )
                    else:
                        return Response(
                            {field_name_for_error: [err_msg]},
                            status=status.HTTP_400_BAD_REQUEST
                        )
            except (Kyc.DoesNotExist, ValueError):
                err_msg = "Invalid KYC record selected."
                if index is not None:
                    return Response(
                        {'error': f"Product at index {index + 1}: {err_msg}"},
                        status=status.HTTP_400_BAD_REQUEST
                    )
                else:
                    return Response(
                        {field_name_for_error: [err_msg]},
                        status=status.HTTP_400_BAD_REQUEST
                    )
            return None

        files_res = validate_trade_product_files(trade_products_data)
        if files_res:
            return files_res

        kyc_res = validate_kyc_approved(trade_data.get('customer_company_name'), 'customer_company_name')
        if kyc_res:
            return kyc_res

        for idx, prod in enumerate(trade_products_data):
            supplier_res = validate_kyc_approved(prod.get('packaging_supplier'), 'packaging_supplier', index=idx)
            if supplier_res:
                return supplier_res

        with transaction.atomic():
            trade_serializer = TradeSerializer(trade, data=trade_data, partial=True)
            if trade_serializer.is_valid():
                trade = trade_serializer.save()
                body=f"Trade updated {trade.trn}"
                subject="KTB Notification"
            else:
                return Response(trade_serializer.errors, status=status.HTTP_400_BAD_REQUEST)

            if trade_products_data:
                existing_values = {
                    (tp.product_code or '').replace('\xa0', ' ').strip(): {
                        "trade_qty": float(tp.trade_qty),
                        "tolerance": float(tp.tolerance),
                        "total_contract_qty": float(tp.total_contract_qty)
                    }
                    for tp in TradeProduct.objects.filter(trade=trade)
                }

                # Check downstream constraints
                has_pre_sp = PreSalePurchase.objects.filter(trn=trade).exists()
                has_sp = SalesPurchase.objects.filter(trn=trade).exists()

                # Validate whether total_contract_qty can be updated for any changed product
                for item in trade_products_data:
                    p_code = (item.get('product_code') or '').replace('\xa0', ' ').strip()
                    previous = existing_values.get(p_code, {})

                    if 'total_contract_qty' in previous and item.get('total_contract_qty') is not None:
                        try:
                            new_qty = round(float(item['total_contract_qty']), 4)
                            prev_qty = round(float(previous['total_contract_qty']), 4)
                        except (ValueError, TypeError):
                            new_qty = prev_qty

                        if new_qty != prev_qty:
                            if has_pre_sp:
                                return Response({
                                    'error': f"Cannot update Total Contract Qty for product '{p_code}': A Pre-Sale/Purchase record already exists for this trade."
                                }, status=status.HTTP_400_BAD_REQUEST)

                            if has_sp:
                                return Response({
                                    'error': f"Cannot update Total Contract Qty for product '{p_code}': A Sales/Purchase record already exists for this trade."
                                }, status=status.HTTP_400_BAD_REQUEST)

                            other_trades = TradeProduct.objects.filter(
                                product_code=p_code,
                                trade__trade_type=trade.trade_type
                            ).exclude(trade=trade).exclude(trade__trade_category__icontains='cancel').select_related('trade')
                            if other_trades.exists():
                                other_trns = ", ".join(list(other_trades.values_list('trade__trn', flat=True).distinct()[:3]))
                                return Response({
                                    'error': f"Cannot update Total Contract Qty for product '{p_code}': Another trade ({other_trns}) already exists for this product code."
                                }, status=status.HTTP_400_BAD_REQUEST)

                # Delete existing trade products
                TradeProduct.objects.filter(trade=trade).delete()
                
                # Create new trade products with previous quantities
                created_products = []
                for item in trade_products_data:
                    p_code = (item.get('product_code') or '').replace('\xa0', ' ').strip()
                    previous = existing_values.get(p_code, {})

                    trade_product = TradeProduct(**item, trade=trade)
                    # Set previous quantity and calculate old adjusted balance value if it existed
                    trade_product.previous_trade_qty = previous.get("trade_qty", 0)
                    trade_product.previous_total_contract_qty = previous.get("total_contract_qty", trade_product.total_contract_qty)

                    if "trade_qty" in previous:
                        prev_base_qty = float(previous.get("trade_qty", 0))
                        prev_tolerance = float(previous.get("tolerance", 0))
                        trade_product.old_value = prev_base_qty + (prev_tolerance / 100) * prev_base_qty
                    else:
                        trade_product.old_value = None

                    trade_product.save()  # This will trigger the save() method with old_value set
                    created_products.append(trade_product)

            # Clear existing trade extra costs and add new ones
            TradeExtraCost.objects.filter(trade=trade).delete()
            if trade_extra_costs_data:
                try:
                    trade_extra_costs = [TradeExtraCost(**item, trade=trade) for item in trade_extra_costs_data]
                    TradeExtraCost.objects.bulk_create(trade_extra_costs)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
            
            # Notify explicitly assigned users
            if notified_user_ids:

                trade.notified_users.add(*notified_user_ids)

            custom_msg = request.data.get('notification_message')
            NotificationService.notify_users_explicit(
                # actor=request.user, 
                actor=actor,
                notified_user_ids=notified_user_ids,
                verb=f"Trade Updated for {trade.trn}", 
                message=custom_msg if custom_msg else f"You have been assigned or updated on Trade {trade.trn} by {request.user.name if hasattr(request.user, 'name') else 'User'}",
                target_url=f"/trade-form/{trade.id}"
            )
            
            # General Broadcast
            NotificationService.notify_all_general(
                # actor=request.user,
                actor=actor,
                verb=f"Trade Updated for {trade.trn}",
                message=f"Trade {trade.trn} was updated.",
                target_url=f"/trade-form/{trade.id}"
            )
            
        return Response(trade_serializer.data, status=status.HTTP_200_OK)

    def delete(self, request, *args, **kwargs):
        pk = kwargs.get('pk')
        
        try:
            trade = Trade.objects.get(pk=pk)
        except Trade.DoesNotExist:
            return Response({'error': 'Trade not found.'}, status=status.HTTP_404_NOT_FOUND)

        if trade.reviewed or trade.approved:
            if not can_user_delete_approved(request.user, ['delete_trade', 'delete_trade_approval', 'delete_trade_approved', 'delete_trade_form', 'delete_trade_form_approved', 'delete_trade_review']):
                return Response(
                    {'error': 'Only Superuser or Manager2 with delete permission can delete reviewed or approved trades.'},
                    status=status.HTTP_403_FORBIDDEN
                )

        if PreSalePurchase.objects.filter(trn=trade).exists():
            return Response(
                {'error': 'Cannot delete this trade because it has associated Pre-Sale/Purchase records.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        if PrePayment.objects.filter(trn=trade).exists():
            return Response(
                {'error': 'Cannot delete this trade because it has associated Pre-Payment records.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        if SalesPurchase.objects.filter(trn=trade).exists():
            return Response(
                {'error': 'Cannot delete this trade because it has associated Sales/Purchase records.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        with transaction.atomic():
            try:
                # Get all trade products before deletion to update traces
                # (a cancelled trade already returned its quantities when it was cancelled)
                trade_products = TradeProduct.objects.none() if trade.is_cancelled else TradeProduct.objects.filter(trade=trade)
                
                # Update TradeProductTrace for each product being deleted
                for product in trade_products:
                    try:
                        trace = TradeProductTrace.objects.get(
                            product_code=product.product_code,
                            trade_type=trade.trade_type
                        )
                        
                        trace.contract_balance_qty += product.trade_qty
                        trace.save()
                    except Exception as e:
                        pass
                
                # Delete the trade (will cascade delete products and extra costs)
                trade.delete()
                return Response(status=status.HTTP_204_NO_CONTENT)
                
            except Exception as e:
                return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

class TradeApproveView(APIView):
    def get(self, request, *args, **kwargs):
        trade_id = kwargs.get('pk')

        # Check if trade_id is provided
        if not trade_id:
            return Response({'detail': 'Trade ID not provided.'}, status=status.HTTP_400_BAD_REQUEST)
        
        notified_users = request.GET.getlist('notifiedUsers[]')
        notified_user_ids = list(map(int, notified_users)) if notified_users else []

        try:
            # Use atomic block for the approval process
            with transaction.atomic():
                # Retrieve the trade object
                trade = Trade.objects.get(id=trade_id)
                if trade.is_cancelled:
                    return Response({'detail': 'This trade is cancelled and cannot be approved.'}, status=status.HTTP_400_BAD_REQUEST)

                # Update trade approval status
                trade.approved = True
                trade.approval_date = date.today()
                trade.save()
                
                actor = request.user if hasattr(request, 'user') and request.user.is_authenticated else None
                
                if notified_user_ids:

                
                    trade.notified_users.add(*notified_user_ids)

                
                custom_msg = request.GET.get('notification_message')
                NotificationService.notify_users_explicit(
                    actor=actor,
                    notified_user_ids=notified_user_ids,
                    verb=f"Trade Approved for {trade.trn}",
                    message=custom_msg if custom_msg else f"You have been notified that Trade {trade.trn} has been approved.",
                    target_url=f"/trade-approved"
                )

                NotificationService.notify_all_general(
                    actor=actor,
                    verb=f"Trade Approved for {trade.trn}",
                    message=f"Trade {trade.trn} has been approved.",
                    target_url=f"/trade-approved"
                )

                # Serialize and return the approved trade
                serializer = TradeSerializer(trade)
                return Response(serializer.data, status=status.HTTP_200_OK)

        except Trade.DoesNotExist:
            return Response({'detail': 'Trade not found.'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            # Log the error or handle it appropriately in a real-world application
            return Response({'detail': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

class TradeReviewView(APIView):
    def get(self, request, *args, **kwargs):
        trade_id = kwargs.get('pk')

        # Check if trade_id is provided
        if not trade_id:
            return Response({'detail': 'Trade ID not provided.'}, status=status.HTTP_400_BAD_REQUEST)
            
        notified_users = request.GET.getlist('notifiedUsers[]')
        notified_user_ids = list(map(int, notified_users)) if notified_users else []

        try:
            # Use atomic block for the approval process
            with transaction.atomic():
                # Retrieve the trade object
                trade = Trade.objects.get(id=trade_id)
                if trade.is_cancelled:
                    return Response({'detail': 'This trade is cancelled and cannot be reviewed.'}, status=status.HTTP_400_BAD_REQUEST)
                # Update trade approval status
                trade.reviewed = True
                trade.save()
                
                actor = request.user if hasattr(request, 'user') and request.user.is_authenticated else None
                
                if notified_user_ids:

                
                    trade.notified_users.add(*notified_user_ids)

                
                custom_msg = request.GET.get('notification_message')
                NotificationService.notify_users_explicit(
                    actor=actor,
                    notified_user_ids=notified_user_ids,
                    verb=f"Trade Reviewed for {trade.trn}",
                    message=custom_msg if custom_msg else f"You have been notified that Trade {trade.trn} has been reviewed.",
                    target_url=f"/trade-approval"
                )

                NotificationService.notify_all_general(
                    actor=actor,
                    verb=f"Trade Reviewed for {trade.trn}",
                    message=f"Trade {trade.trn} has been reviewed.",
                    target_url=f"/trade-approval"
                )
                
                # Serialize and return the approved trade
                serializer = TradeSerializer(trade)
                return Response(serializer.data, status=status.HTTP_200_OK)

        except Trade.DoesNotExist:
            return Response({'detail': 'Trade not found.'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            # Log the error or handle it appropriately in a real-world application
            return Response({'detail': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)




class TradeProductViewSet(viewsets.ModelViewSet):
    queryset = TradeProduct.objects.all()
    serializer_class = TradeProductSerializer

class TradeExtraCostViewSet(viewsets.ModelViewSet):
    queryset = TradeExtraCost.objects.all()
    serializer_class = TradeExtraCostSerializer

class PaymentTermViewSet(viewsets.ModelViewSet):
    queryset = PaymentTerm.objects.all()
    serializer_class = PaymentTermSerializer

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if Trade.objects.filter(payment_term=str(instance.id)).exists():
            return Response(
                {"detail": "Cannot delete this payment term because it is associated with existing trades."},
                status=status.HTTP_400_BAD_REQUEST
            )
        self.perform_destroy(instance)
        return Response(status=status.HTTP_204_NO_CONTENT)

class PreSalePurchaseView(APIView):
    filter_backends = [DjangoFilterBackend]
    filterset_class = PreSalePurchaseFilter

    def get(self, request, *args, **kwargs):
        pre_sp_id = kwargs.get('pk')  # URL parameter for PreSalePurchase ID
        
        if pre_sp_id:  # If `pk` is provided, retrieve a specific PreSalePurchase
            try:
                pre_sp = get_authorized_queryset(request, PreSalePurchase.objects.all()).select_related('trn').prefetch_related(
                    'trn__trade_products',
                    'trn__trade_extra_costs',
                    'predocument_set',
                    'acknowledgedpi_set',
                    'acknowledgedpo_set'
                ).get(pk=pre_sp_id)
            except PreSalePurchase.DoesNotExist:
                return Response({'error': 'PreSalePurchase not found'}, status=status.HTTP_404_NOT_FOUND)

            context = get_serializer_context_cache(request)
            pre_sp_serializer = PreSalePurchaseSerializer(pre_sp, context=context)
            return Response(pre_sp_serializer.data)

        else:
            queryset = get_authorized_queryset(request, PreSalePurchase.objects.all()).select_related('trn').prefetch_related(
                'trn__trade_products',
                'trn__trade_extra_costs',
                'predocument_set',
                'acknowledgedpi_set',
                'acknowledgedpo_set'
            )
            filterset = PreSalePurchaseFilter(request.GET, queryset=queryset)

            if not filterset.is_valid():
                return Response(filterset.errors, status=status.HTTP_400_BAD_REQUEST)

            context = get_serializer_context_cache(request)
            if 'page' in request.query_params:
                paginator = TradeMgtPagination()
                page = paginator.paginate_queryset(filterset.qs, request)
                serializer = PreSalePurchaseSerializer(page, many=True, context=context)
                return paginator.get_paginated_response(serializer.data)
            
            serializer = PreSalePurchaseSerializer(filterset.qs, many=True, context=context)
            return Response(serializer.data)

    def post(self, request, *args, **kwargs):
        data = request.data
        notified_users = request.data.getlist('notifiedUsers[]') if hasattr(request.data, 'getlist') else request.data.get('notifiedUsers[]', [])
        notified_user_ids = list(map(int, notified_users)) if notified_users else []
        
        # Prepare trade data separately
        pre_sp_data = {
            'trn': data.get('trn'),
            'date': data.get('date'),
            'doc_issuance_date': data.get('doc_issuance_date'),
          
            'remarks': data.get('remarks'),
        }
        document_required_data=[]
        acknowledged_pi_data = []
        acknowledged_po_data = []

        k = 0
        while f'documentRequired[{k}].name' in data:
            doc_data = {
                'name': data.get(f'documentRequired[{k}].name'),
            }
            document_required_data.append(doc_data)
            k += 1

        i = 0
        while f'acknowledgedPI[{i}].ackn_pi_name' in data:
            pi_name = data.get(f'acknowledgedPI[{i}].ackn_pi_name')
            pi_file = request.FILES.get(f'acknowledgedPI[{i}].ackn_pi', None)
            if (pi_name and pi_name.strip()) or pi_file:
                pi_data = {
                    'ackn_pi_name': pi_name,
                    'ackn_pi': pi_file,
                }
                acknowledged_pi_data.append(pi_data)
            i += 1

        j = 0
        while f'acknowledgedPO[{j}].ackn_po_name' in data:
            po_name = data.get(f'acknowledgedPO[{j}].ackn_po_name')
            po_file = request.FILES.get(f'acknowledgedPO[{j}].ackn_po', None)
            if (po_name and po_name.strip()) or po_file:
                po_data = {
                    'ackn_po_name': po_name,
                    'ackn_po': po_file,
                }
                acknowledged_po_data.append(po_data)
            j += 1
        
        with transaction.atomic():
            pre_sp_serializer = PreSalePurchaseSerializer(data=pre_sp_data)
            if pre_sp_serializer.is_valid():
                pre_sp = pre_sp_serializer.save(created_by=request.user)
            else:
                return Response(pre_sp_serializer.errors, status=status.HTTP_400_BAD_REQUEST)
            
            if document_required_data:
                try:
                    docs = [PreDocument(**item, presalepurchase=pre_sp) for item in document_required_data]
                    PreDocument.objects.bulk_create(docs)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
            
            if acknowledged_pi_data:
                try:
                    pis = [AcknowledgedPI(**item, presalepurchase=pre_sp) for item in acknowledged_pi_data]
                    AcknowledgedPI.objects.bulk_create(pis)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
                
            if acknowledged_po_data:
                try:
                    pos = [AcknowledgedPO(**item, presalepurchase=pre_sp) for item in acknowledged_po_data]
                    AcknowledgedPO.objects.bulk_create(pos)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

            if notified_user_ids:


                pre_sp.notified_users.add(*notified_user_ids)


            custom_msg = request.data.get('notification_message')
            NotificationService.notify_users_explicit(
                # actor=request.user if hasattr(request, 'user') and request.user.is_authenticated else None, 
                actor=actor,
                notified_user_ids=notified_user_ids,
                verb=f"PreSalePurchase Created for {pre_sp.trn.trn}", 
                message=custom_msg if custom_msg else f"You have been assigned to PreSalePurchase {pre_sp.trn} by {request.user.name if hasattr(request.user, 'name') else 'System'}",
                target_url=f"/pre-sale-purchase"
            )
            
            NotificationService.notify_all_general(
                actor=request.user if hasattr(request, 'user') and request.user.is_authenticated else None,
                verb=f"New PreSalePurchase for {pre_sp.trn.trn}",
                message=f"PreSalePurchase {pre_sp.trn} was created.",
                target_url=f"/pre-sale-purchase"
            )

        return Response(pre_sp_serializer.data, status=status.HTTP_201_CREATED)

    

    def put(self, request, *args, **kwargs):
        pk = kwargs.get('pk')
        data = request.data
        
        try:
            pre_sp = PreSalePurchase.objects.get(pk=pk)
        except PreSalePurchase.DoesNotExist:
            return Response({'error': 'PreSalePurchase not found'}, status=status.HTTP_404_NOT_FOUND)

        notified_users = request.data.getlist('notifiedUsers[]') if hasattr(request.data, 'getlist') else request.data.get('notifiedUsers[]', [])
        notified_user_ids = list(map(int, notified_users)) if notified_users else []

        # Prepare trade data separately
        pre_sp_data = {
            'trn': data.get('trn'),
            'date': data.get('date'),
            'doc_issuance_date': data.get('doc_issuance_date'),
            
            'remarks': data.get('remarks'),
        }
        document_required_data=[]
        acknowledged_pi_data = []
        acknowledged_po_data = []

        k = 0
        while f'documentRequired[{k}].name' in data:
            doc_data = {
                'name': data.get(f'documentRequired[{k}].name'),
            }
            document_required_data.append(doc_data)
            k += 1

        i = 0
        while f'acknowledgedPI[{i}].ackn_pi_name' in data:
            pi_name = data.get(f'acknowledgedPI[{i}].ackn_pi_name')
            pi_file = request.FILES.get(f'acknowledgedPI[{i}].ackn_pi', None)
            if not pi_file and pi_name:
                existing_pi = AcknowledgedPI.objects.filter(presalepurchase=pre_sp, ackn_pi_name=pi_name).first()
                if existing_pi:
                    pi_file = existing_pi.ackn_pi  # retain existing file
            if (pi_name and pi_name.strip()) or pi_file:
                pi_data = {
                    'ackn_pi_name': pi_name,
                    'ackn_pi': pi_file,
                }
                acknowledged_pi_data.append(pi_data)
            i += 1

        j = 0
        while f'acknowledgedPO[{j}].ackn_po_name' in data:
            po_name = data.get(f'acknowledgedPO[{j}].ackn_po_name')
            po_file = request.FILES.get(f'acknowledgedPO[{j}].ackn_po', None)
            if not po_file and po_name:
                existing_po = AcknowledgedPO.objects.filter(presalepurchase=pre_sp, ackn_po_name=po_name).first()
                if existing_po:
                    po_file = existing_po.ackn_po  # retain existing file
            if (po_name and po_name.strip()) or po_file:
                po_data = {
                    'ackn_po_name': po_name,
                    'ackn_po': po_file,
                }
                acknowledged_po_data.append(po_data)
            j += 1
       
        with transaction.atomic():
            pre_sp_serializer = PreSalePurchaseSerializer(pre_sp, data=pre_sp_data, partial=True)
            if pre_sp_serializer.is_valid():
                pre_sp = pre_sp_serializer.save()
            else:
                return Response(pre_sp_serializer.errors, status=status.HTTP_400_BAD_REQUEST)
            
            if document_required_data:
                # Clear existing trade products and add new ones
                PreDocument.objects.filter(presalepurchase=pre_sp).delete()
                try:
                    docs = [PreDocument(**item, presalepurchase=pre_sp) for item in document_required_data]
                    PreDocument.objects.bulk_create(docs)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
           
            if acknowledged_pi_data:
                # Clear existing trade products and add new ones
                AcknowledgedPI.objects.filter(presalepurchase=pre_sp).delete()
               
                try:
                    pis = [AcknowledgedPI(**item, presalepurchase=pre_sp) for item in acknowledged_pi_data]
                    AcknowledgedPI.objects.bulk_create(pis)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

            if acknowledged_po_data:
                # Clear existing trade extra costs and add new ones
                AcknowledgedPO.objects.filter(presalepurchase=pre_sp).delete()
                try:
                    pos = [AcknowledgedPO(**item, presalepurchase=pre_sp) for item in acknowledged_po_data]
                    AcknowledgedPO.objects.bulk_create(pos)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

            if notified_user_ids:


                pre_sp.notified_users.add(*notified_user_ids)


            custom_msg = request.data.get('notification_message')
            NotificationService.notify_users_explicit(
                # actor=request.user if hasattr(request, 'user') and request.user.is_authenticated else None, 
                actor=actor,
                notified_user_ids=notified_user_ids,
                verb=f"PreSalePurchase Updated for {pre_sp.trn.trn}", 
                message=custom_msg if custom_msg else f"You have been assigned to updated PreSalePurchase {pre_sp.trn} by {request.user.name if hasattr(request.user, 'name') else 'System'}",
                target_url=f"/pre-sale-purchase"
            )
            
            NotificationService.notify_all_general(
                actor=request.user if hasattr(request, 'user') and request.user.is_authenticated else None,
                verb=f"PreSalePurchase Updated for {pre_sp.trn.trn}",
                message=f"PreSalePurchase {pre_sp.trn} was updated.",
                target_url=f"/pre-sale-purchase"
            )

        return Response(pre_sp_serializer.data, status=status.HTTP_200_OK)

    def delete(self, request, *args, **kwargs):
        pk = kwargs.get('pk')

        try:
            pre_sp = PreSalePurchase.objects.get(pk=pk)
        except PreSalePurchase.DoesNotExist:
            return Response({'error': 'PreSalePurchase not found'}, status=status.HTTP_404_NOT_FOUND)

        if pre_sp.approved:
            if not can_user_delete_approved(request.user, ['delete_presalepurchase', 'delete_pre_sale_purchase', 'delete_pre_sp']):
                return Response(
                    {'error': 'Only Superuser or Manager2 with delete permission can delete approved Pre-Sale/Purchase records.'},
                    status=status.HTTP_403_FORBIDDEN
                )

        if PrePayment.objects.filter(trn=pre_sp.trn).exists():
            return Response(
                {'error': 'Cannot delete this Pre-Sale/Purchase record because it has associated Pre-Payment records.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        with transaction.atomic():
            # Delete related trade products and extra costs
            PreDocument.objects.filter(presalepurchase=pre_sp).delete()
            AcknowledgedPI.objects.filter(presalepurchase=pre_sp).delete()
            AcknowledgedPO.objects.filter(presalepurchase=pre_sp).delete()
            pre_sp.delete()

        return Response({'message': 'PreSalePurchase deleted successfully'}, status=status.HTTP_204_NO_CONTENT)
    
class AcknowledgedPIViewSet(viewsets.ModelViewSet):
    queryset = AcknowledgedPI.objects.all()
    serializer_class = AcknowledgedPISerializer

class PreDocumentViewSet(viewsets.ModelViewSet):
    queryset = PreDocument.objects.all()
    serializer_class = PreDocumentSerializer

class AcknowledgedPOViewSet(viewsets.ModelViewSet):
    queryset = AcknowledgedPO.objects.all()
    serializer_class = AcknowledgedPOSerializer

class DocumentsRequiredViewSet(viewsets.ModelViewSet):
    queryset = DocumentsRequired.objects.all()
    serializer_class = DocumentsRequiredSerializer

class PreSalePurchaseApprove(APIView):
    def get(self, request, *args, **kwargs):
        presp_id = kwargs.get('pk')
    
        if not presp_id:
            return Response({'detail': 'Pre Sales/Purchase ID not provided.'}, status=status.HTTP_400_BAD_REQUEST)

        notified_users = request.GET.getlist('notifiedUsers[]')
        notified_user_ids = list(map(int, notified_users)) if notified_users else []
        custom_msg = request.GET.get('notification_message')

        try:
            with transaction.atomic():
                presp = PreSalePurchase.objects.get(id=presp_id)
                presp.approved = True
                presp.save()

                actor = request.user if hasattr(request, 'user') and request.user.is_authenticated else None
                
                if notified_user_ids:
                    NotificationService.notify_users_explicit(
                        actor=actor,
                        notified_user_ids=notified_user_ids,
                        verb=f"PreSalePurchase Approved for {presp.trn.trn if hasattr(presp, 'trn') and hasattr(presp.trn, 'trn') else presp_id}",
                        message=custom_msg if custom_msg else f"You have been notified that PreSalePurchase for {presp.trn if hasattr(presp, 'trn') else presp_id} has been approved.",
                        target_url=f"/pre-sale-purchase"
                    )

                NotificationService.notify_all_general(
                    actor=actor,
                    verb=f"PreSalePurchase Approved for {presp.trn.trn if hasattr(presp, 'trn') and hasattr(presp.trn, 'trn') else presp_id}",
                    message=f"PreSalePurchase {presp.trn if hasattr(presp, 'trn') else presp_id} has been approved.",
                    target_url=f"/pre-sale-purchase"
                )
                
                serializer = PreSalePurchaseSerializer(presp)
                return Response(serializer.data, status=status.HTTP_200_OK)
        except PreSalePurchase.DoesNotExist:
            return Response({'detail': 'Pre Sales/Purchase not found.'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            return Response({'detail': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)   

class PrePaymentView(APIView):
    filter_backends = [DjangoFilterBackend]
    filterset_class = PrePaymentFilter

    def get(self, request, *args, **kwargs):
        prepayment_id = kwargs.get('pk')  # URL parameter for trade ID
        
        if prepayment_id:  # If `pk` is provided, retrieve a specific trade
            try:
                prepayment = get_authorized_queryset(request, PrePayment.objects.all()).select_related('trn').prefetch_related(
                    'trn__trade_products',
                    'trn__trade_extra_costs',
                    'lccopy_set',
                    'lcammendment_set',
                    'advancettcopy_set'
                ).get(pk=prepayment_id)
            except PrePayment.DoesNotExist:
                return Response({'error': 'PrePayment not found'}, status=status.HTTP_404_NOT_FOUND)

            context = get_serializer_context_cache(request)
            prepayment_serializer = PrePaymentSerializer(prepayment, context=context)
            response_data = prepayment_serializer.data
            response_data['lcCopies'] = response_data.get('lcCopy')
            response_data['lcAmmendments'] = response_data.get('lcAmmendment')
            response_data['advanceTTCopies'] = response_data.get('advanceTTCopy')
            return Response(response_data)

        else:
            queryset = get_authorized_queryset(request, PrePayment.objects.all()).select_related('trn').prefetch_related(
                'trn__trade_products',
                'trn__trade_extra_costs',
                'lccopy_set',
                'lcammendment_set',
                'advancettcopy_set'
            )
            filterset = PrePaymentFilter(request.GET, queryset=queryset)

            if not filterset.is_valid():
                return Response(filterset.errors, status=status.HTTP_400_BAD_REQUEST)

            context = get_serializer_context_cache(request)
            if 'page' in request.query_params:
                paginator = TradeMgtPagination()
                page = paginator.paginate_queryset(filterset.qs, request)
                serializer = PrePaymentSerializer(page, many=True, context=context)
                return paginator.get_paginated_response(serializer.data)
            
            serializer = PrePaymentSerializer(filterset.qs, many=True, context=context)
            return Response(serializer.data)
    
    def post(self, request, *args, **kwargs):
        data = request.data
        notified_users = request.data.getlist('notifiedUsers[]') if hasattr(request.data, 'getlist') else request.data.get('notifiedUsers[]', [])
        notified_user_ids = list(map(int, notified_users)) if notified_users else []
        
        # Prepare trade data separately
        prepayment_data = {
            'trn': data.get('trn'),
            # 'adv_due_date':data.get('adv_due_date'),
            # 'as_per_pi_advance': data.get('as_per_pi_advance'),
            'lc_number': data.get('lc_number'),
            'lc_opening_bank': data.get('lc_opening_bank'),
            'advance_received': data.get('advance_received'),
            'date_of_receipt': data.get('date_of_receipt'),
            'advance_paid': data.get('advance_paid'),
            'date_of_payment': data.get('date_of_payment'),
            'lc_expiry_date': data.get('lc_expiry_date'),
            'latest_shipment_date_in_lc': data.get('latest_shipment_date_in_lc'),
            'remarks': data.get('remarks'),
            'advance_amount': data.get('advance_amount'),
        }

        lc_copies_data = []
        lc_ammendments_data = []
        advance_tt_copies_data = []

        i = 0
        while f'lcCopies[{i}].name' in data:
            lc_copy_data = {
                'name': data.get(f'lcCopies[{i}].name'),
                'lc_copy': request.FILES.get(f'lcCopies[{i}].lc_copy',None),  # Handle binary data as needed
            }
            lc_copies_data.append(lc_copy_data)
            i += 1

        j = 0
        while f'lcAmmendments[{j}].name' in data:
            lc_ammend_data = {
                'name': data.get(f'lcAmmendments[{j}].name'),
                'lc_ammendment': request.FILES.get(f'lcAmmendments[{j}].lc_ammendment',None),
            }
            lc_ammendments_data.append(lc_ammend_data)
            j += 1
        
        k = 0
        while f'advanceTTCopies[{k}].name' in data:
            advance_tt_copies = {
                'name': data.get(f'advanceTTCopies[{k}].name'),
                'advance_tt_copy': request.FILES.get(f'advanceTTCopies[{k}].advance_tt_copy',None),
            }
            advance_tt_copies_data.append(advance_tt_copies)
            k += 1

        with transaction.atomic():
            prepayment_serializer = PrePaymentSerializer(data=prepayment_data)
            if prepayment_serializer.is_valid():
                prepayment = prepayment_serializer.save(created_by=request.user)
            else:
                return Response(prepayment_serializer.errors, status=status.HTTP_400_BAD_REQUEST)
            
            if lc_copies_data:
                try:
                    
                    lc_copies = [LcCopy(**item, prepayment=prepayment) for item in lc_copies_data]
                    LcCopy.objects.bulk_create(lc_copies)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
                
            if lc_ammendments_data:
                try:
                    lc_ammends = [LcAmmendment(**item, prepayment=prepayment) for item in lc_ammendments_data]
                    LcAmmendment.objects.bulk_create(lc_ammends)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
            
            if advance_tt_copies_data:
                try:
                    advance_tt_copies = [AdvanceTTCopy(**item, prepayment=prepayment) for item in advance_tt_copies_data]
                    AdvanceTTCopy.objects.bulk_create(advance_tt_copies)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
           
            if prepayment.trn.trade_type.lower() == 'purchase':
                prepayment.advance_amount= prepayment.advance_paid
            elif prepayment.trn.trade_type.lower() == 'sales':  
                prepayment.advance_amount= prepayment.advance_received
            prepayment.save()

            if notified_user_ids:


                prepayment.notified_users.add(*notified_user_ids)


            custom_msg = request.data.get('notification_message')
            NotificationService.notify_users_explicit(
                # actor=request.user if hasattr(request, 'user') and request.user.is_authenticated else None, 
                actor=actor,
                notified_user_ids=notified_user_ids,
                verb=f"PrePayment Created for {prepayment.trn.trn}", 
                message=custom_msg if custom_msg else f"You have been assigned to PrePayment {prepayment.trn} by {request.user.name if hasattr(request.user, 'name') else 'System'}",
                target_url=f"/pre-payment"
            )
            
            NotificationService.notify_all_general(
                actor=request.user if hasattr(request, 'user') and request.user.is_authenticated else None,
                verb=f"New PrePayment for {prepayment.trn.trn}",
                message=f"PrePayment {prepayment.trn} was created.",
                target_url=f"/pre-payment"
            )

        return Response(prepayment_serializer.data, status=status.HTTP_201_CREATED)

    def put(self, request, *args, **kwargs):
        pk = kwargs.get('pk')
        data = request.data
        
        notified_users = request.data.getlist('notifiedUsers[]') if hasattr(request.data, 'getlist') else request.data.get('notifiedUsers[]', [])
        notified_user_ids = list(map(int, notified_users)) if notified_users else []
        
        try:
            prepayment = PrePayment.objects.get(pk=pk)
        except PrePayment.DoesNotExist:
            return Response({'error': 'PrePayment not found'}, status=status.HTTP_404_NOT_FOUND)

        # Prepare trade data separately
        prepayment_data = {
            'trn': data.get('trn'),
            # 'adv_due_date':data.get('adv_due_date'),
            # 'as_per_pi_advance': data.get('as_per_pi_advance'),
            'lc_number': data.get('lc_number'),
            'lc_opening_bank': data.get('lc_opening_bank'),
            'advance_received': data.get('advance_received'),
            'date_of_receipt': data.get('date_of_receipt'),
            'advance_paid': data.get('advance_paid'),
            'date_of_payment': data.get('date_of_payment'),
            'lc_expiry_date': data.get('lc_expiry_date'),
            'latest_shipment_date_in_lc': data.get('latest_shipment_date_in_lc'),
            'remarks': data.get('remarks'),
        }

        lc_copies_data = []
        lc_ammendments_data = []
        advance_tt_copies_data = []

        i = 0
        while f'lcCopies[{i}].name' in data:
            doc_file1 = request.FILES.get(f'lcCopies[{i}].lc_copy',None)
            if not doc_file1:
                existing_doc = LcCopy.objects.filter(prepayment=prepayment, name=data.get(f'lcCopies[{i}].name')).first()
                if existing_doc:
                    doc_file1 = existing_doc.lc_copy  # retain existing file

            lc_copy_data = {
                'name': data.get(f'lcCopies[{i}].name'),
                'lc_copy': doc_file1,  # Handle binary data as needed
            }
            lc_copies_data.append(lc_copy_data)
            i += 1

        j = 0
        while f'lcAmmendments[{j}].name' in data:
            doc_file2 = request.FILES.get(f'lcAmmendments[{j}].lc_ammendment',None)
            if not doc_file2:
                existing_doc = LcAmmendment.objects.filter(prepayment=prepayment, name=data.get(f'lcAmmendments[{j}].name')).first()
                if existing_doc:
                    doc_file2 = existing_doc.lc_ammendment  # retain existing file

            lc_ammend_data = {
                'name': data.get(f'lcAmmendments[{j}].name'),
                'lc_ammendment': doc_file2,
            }
            lc_ammendments_data.append(lc_ammend_data)
            j += 1
        
        k = 0
        while f'advanceTTCopies[{k}].name' in data:
            doc_file3 = request.FILES.get(f'advanceTTCopies[{k}].advance_tt_copy',None)
            if not doc_file3:
                existing_doc = AdvanceTTCopy.objects.filter(prepayment=prepayment, name=data.get(f'advanceTTCopies[{k}].name')).first()
                if existing_doc:
                    doc_file3 = existing_doc.advance_tt_copy  # retain existing file
            advance_tt_copies = {
                'name': data.get(f'advanceTTCopies[{k}].name'),
                'advance_tt_copy': doc_file3,
            }
            advance_tt_copies_data.append(advance_tt_copies)
            k += 1
       
        with transaction.atomic():

            if prepayment.trn.trade_type.lower() == 'purchase':
                prepayment.advance_amount-= prepayment.advance_paid
            elif prepayment.trn.trade_type.lower() == 'sales':  
                prepayment.advance_amount-= prepayment.advance_received
            prepayment.save()

            prepayment_serializer = PrePaymentSerializer(prepayment, data=prepayment_data, partial=True)
            if prepayment_serializer.is_valid():
                prepayment = prepayment_serializer.save()
            else:
                return Response(prepayment_serializer.errors, status=status.HTTP_400_BAD_REQUEST)
           
            if lc_copies_data:
                # Clear existing trade products and add new ones
                LcCopy.objects.filter(prepayment=prepayment).delete()
               
                try:
                    lc_copies = [LcCopy(**item, prepayment=prepayment) for item in lc_copies_data]
                    LcCopy.objects.bulk_create(lc_copies)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

            if lc_ammendments_data:
                # Clear existing trade extra costs and add new ones
                LcAmmendment.objects.filter(prepayment=prepayment).delete()
                try:
                    lc_ammendment = [LcAmmendment(**item, prepayment=prepayment) for item in lc_ammendments_data]
                    LcAmmendment.objects.bulk_create(lc_ammendment)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
            
            if advance_tt_copies_data:
                # Clear existing trade extra costs and add new ones
                AdvanceTTCopy.objects.filter(prepayment=prepayment).delete()
                try:
                    advance_tt_copies = [AdvanceTTCopy(**item, prepayment=prepayment) for item in advance_tt_copies_data]
                    AdvanceTTCopy.objects.bulk_create(advance_tt_copies)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
            
            if prepayment.trn.trade_type.lower() == 'purchase':
                prepayment.advance_amount+= prepayment.advance_paid
            elif prepayment.trn.trade_type.lower() == 'sales':  
                prepayment.advance_amount+= prepayment.advance_received
            prepayment.save()

            if notified_user_ids:


                prepayment.notified_users.add(*notified_user_ids)


            custom_msg = request.data.get('notification_message')
            NotificationService.notify_users_explicit(
                # actor=request.user if hasattr(request, 'user') and request.user.is_authenticated else None, 
                actor=actor,
                notified_user_ids=notified_user_ids,
                verb=f"PrePayment Updated for {prepayment.trn.trn}", 
                message=custom_msg if custom_msg else f"You have been assigned to updated PrePayment {prepayment.trn} by {request.user.name if hasattr(request.user, 'name') else 'System'}",
                target_url=f"/pre-payment"
            )
            
            NotificationService.notify_all_general(
                actor=request.user if hasattr(request, 'user') and request.user.is_authenticated else None,
                verb=f"PrePayment Updated for {prepayment.trn.trn}",
                message=f"PrePayment {prepayment.trn} was updated.",
                target_url=f"/pre-payment"
            )

        return Response(prepayment_serializer.data, status=status.HTTP_200_OK)
    
    def delete(self, request, *args, **kwargs):
        pk = kwargs.get('pk')

        try:
            prepayment = PrePayment.objects.get(pk=pk)
        except PrePayment.DoesNotExist:
            return Response({'error': 'PrePayment not found'}, status=status.HTTP_404_NOT_FOUND)

        if prepayment.reviewed:
            if not can_user_delete_approved(request.user, ['delete_prepayment', 'delete_pre_payment']):
                return Response(
                    {'error': 'Only Superuser or Manager2 with delete permission can delete reviewed Pre-Payment records.'},
                    status=status.HTTP_403_FORBIDDEN
                )

        if SalesPurchase.objects.filter(trn=prepayment.trn).exists():
            return Response(
                {'error': 'Cannot delete this Pre-Payment record because it has associated Sales/Purchase records.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        with transaction.atomic():
            # Delete related trade products and extra costs
            LcCopy.objects.filter(prepayment=prepayment).delete()
            LcAmmendment.objects.filter(prepayment=prepayment).delete()
            AdvanceTTCopy.objects.filter(prepayment=prepayment).delete()
            prepayment.delete()

        return Response({'message': 'PrePayment deleted successfully'}, status=status.HTTP_204_NO_CONTENT)

class LcCopyViewSet(viewsets.ModelViewSet):
    queryset = LcCopy.objects.all()
    serializer_class = LcCopySerializer

class LcAmmendmentViewSet(viewsets.ModelViewSet):
    queryset = LcAmmendment.objects.all()
    serializer_class = LcAmmendmentSerializer

class AdvanceTTCopyViewSet(viewsets.ModelViewSet):
    queryset = AdvanceTTCopy.objects.all()
    serializer_class = AdvanceTTCopySerializer

class PrePaymentReview(APIView):
    def get(self, request, *args, **kwargs):
        prepay_id = kwargs.get('pk')
    
        if not prepay_id:
            return Response({'detail': 'Pre payment ID not provided.'}, status=status.HTTP_400_BAD_REQUEST)

        notified_users = request.GET.getlist('notifiedUsers[]')
        notified_user_ids = list(map(int, notified_users)) if notified_users else []

        try:
            with transaction.atomic():
                prepay = PrePayment.objects.get(id=prepay_id)
                prepay.reviewed = True
                prepay.save()
                
                actor = request.user if hasattr(request, 'user') and request.user.is_authenticated else None
                
                if notified_user_ids and hasattr(prepay, 'notified_users'):

                
                    prepay.notified_users.add(*notified_user_ids)

                
                custom_msg = request.GET.get('notification_message')
                NotificationService.notify_users_explicit(
                    actor=actor,
                    notified_user_ids=notified_user_ids,
                    verb=f"PrePayment Reviewed for {prepay.trn.trn}",
                    message=custom_msg if custom_msg else f"You have been notified that PrePayment has been reviewed.",
                    target_url=f"/pre-payment"
                )

                NotificationService.notify_all_general(
                    actor=actor,
                    verb=f"PrePayment Reviewed for {prepay.trn.trn}",
                    message=f"PrePayment has been reviewed.",
                    target_url=f"/pre-payment"
                )
                
                serializer = PrePaymentSerializer(prepay)
                return Response(serializer.data, status=status.HTTP_200_OK)
        except PrePayment.DoesNotExist:
            return Response({'detail': 'Pre payment not found.'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            return Response({'detail': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)   

class SalesPurchaseView(APIView):
    filter_backends = [DjangoFilterBackend]
    filterset_class = SalesPurchaseFilter

    def get(self, request, *args, **kwargs):
        sp_id = kwargs.get('pk')  # URL parameter for trade ID
        
        if sp_id:  # If `pk` is provided, retrieve a specific trade
            try:
                sp = get_authorized_queryset(request, SalesPurchase.objects.all()).select_related('trn').prefetch_related(
                    'trn__trade_products',
                    'trn__trade_extra_costs',
                    'sp_product',
                    'sp_extra_charges',
                    'packinglist_set',
                    'invoice_set',
                    'coa_set',
                    'bl_copy_set'
                ).get(pk=sp_id)
            except SalesPurchase.DoesNotExist:
                return Response({'error': 'SalesPurchase not found'}, status=status.HTTP_404_NOT_FOUND)

            context = get_serializer_context_cache(request)
            sp_serializer = SalesPurchaseSerializer(sp, context=context)
            response_data = sp_serializer.data
            response_data['salesPurchaseProducts'] = response_data.get('sp_product')
            response_data['extraCharges'] = response_data.get('sp_extra_charges')
            response_data['packingLists'] = response_data.get('packingList')
            response_data['invoices'] = InvoiceSerializer(sp.invoice_set.all(), many=True).data
            response_data['coas'] = COASerializer(sp.coa_set.all(), many=True).data
            response_data['blCopies'] = BL_CopySerializer(sp.bl_copy_set.all(), many=True).data

            return Response(response_data)

        else:
            queryset = get_authorized_queryset(request, SalesPurchase.objects.all()).select_related('trn').prefetch_related(
                'trn__trade_products',
                'trn__trade_extra_costs',
                'sp_product',
                'sp_extra_charges',
                'packinglist_set',
                'invoice_set',
                'coa_set',
                'bl_copy_set'
            )
            
            exclude_paymentfinance = request.query_params.get('exclude_paymentfinance')
            if exclude_paymentfinance == 'true':
                exclude_qs = PaymentFinance.objects.all()
                current_paymentfinance_id = request.query_params.get('current_paymentfinance_id')
                if current_paymentfinance_id and current_paymentfinance_id not in ['undefined', 'null', '']:
                    exclude_qs = exclude_qs.exclude(id=current_paymentfinance_id)
                excluded_sp_ids = exclude_qs.values_list('sp_id', flat=True)
                queryset = queryset.exclude(id__in=excluded_sp_ids)

            pf_approved = request.query_params.get('pf_approved')
            if pf_approved == 'true':
                queryset = queryset.filter(pfs__reviewed=True).distinct()

            filterset = SalesPurchaseFilter(request.GET, queryset=queryset)

            if not filterset.is_valid():
                return Response(filterset.errors, status=status.HTTP_400_BAD_REQUEST)

            context = get_serializer_context_cache(request)
            if 'page' in request.query_params:
                paginator = TradeMgtPagination()
                page = paginator.paginate_queryset(filterset.qs, request)
                serializer = SalesPurchaseSerializer(page, many=True, context=context)
                return paginator.get_paginated_response(serializer.data)
            
            serializer = SalesPurchaseSerializer(filterset.qs, many=True, context=context)
            return Response(serializer.data)
    
    def post(self, request, *args, **kwargs):
        data = request.data
        notified_users = request.data.getlist('notifiedUsers[]') if hasattr(request.data, 'getlist') else request.data.get('notifiedUsers[]', [])
        notified_user_ids = list(map(int, notified_users)) if notified_users else []

        # Prepare trade data separately
        sp_data = {
            'trn': data.get('trn'),
            'invoice_date': data.get('invoice_date'),
            'invoice_number': data.get('invoice_number'),
            'invoice_amount': data.get('invoice_amount'),
            # 'commission_value': data.get('commission_value'),
            'bl_number': data.get('bl_number'),
            # 'bl_qty': data.get('bl_qty'),
            'bl_fees': data.get('bl_fees'),
            'bl_collection_cost': data.get('bl_collection_cost'),
            'bl_date': data.get('bl_date'),
            # 'total_packing_cost': data.get('total_packing_cost'),
            # 'packaging_supplier': data.get('packaging_supplier'),
            # 'logistic_supplier': data.get('logistic_supplier'),
            # 'batch_number': data.get('batch_number'),
            # 'production_date': data.get('production_date'),
            'logistic_cost': data.get('logistic_cost'),
            'logistic_cost_due_date': data.get('logistic_cost_due_date'),
            'liner': data.get('liner'),
            'pod': data.get('pod'),
            'pol': data.get('pol'),
            'etd': data.get('etd'),
            'eta': data.get('eta'),
            'shipment_status': data.get('shipment_status'),
            'remarks': data.get('remarks')
        }
        sp_products_data = []
        sp_extra_charges_data = []
        packing_list_data = []
        # invoices_data = []
        # coas_data = []
        # bl_copies_data = []

        h = 0
        while f'salesPurchaseProducts[{h}].product_name' in data:
            sp_product = {
                'product_name': data.get(f'salesPurchaseProducts[{h}].product_name'),
                'hs_code': data.get(f'salesPurchaseProducts[{h}].hs_code'),  
                'tolerance': data.get(f'salesPurchaseProducts[{h}].tolerance'),  
                'batch_number': data.get(f'salesPurchaseProducts[{h}].batch_number'),  
                'production_date': data.get(f'salesPurchaseProducts[{h}].production_date'),  
                'bl_qty': data.get(f'salesPurchaseProducts[{h}].bl_qty'),
                'pending_qty': data.get(f'salesPurchaseProducts[{h}].pending_qty'),   
                'trade_qty_unit': data.get(f'salesPurchaseProducts[{h}].trade_qty_unit'),  
                'bl_value': data.get(f'salesPurchaseProducts[{h}].bl_value'), 
                'product_code': data.get(f'salesPurchaseProducts[{h}].product_code'), 
                'selected_currency_rate': data.get(f'salesPurchaseProducts[{h}].selected_currency_rate'),  
                'rate_in_usd': data.get(f'salesPurchaseProducts[{h}].rate_in_usd'), 
                'logistic': data.get(f'salesPurchaseProducts[{h}].logistic'), 
            }
            sp_products_data.append(sp_product)
            h += 1

        i = 0
        while f'extraCharges[{i}].name' in data:
            sp_extras = {
                'name': data.get(f'extraCharges[{i}].name'),
                'charge': data.get(f'extraCharges[{i}].charge'),  # Handle binary data as needed
            }
            sp_extra_charges_data.append(sp_extras)
            i += 1

        j = 0
        while f'packingLists[{j}].name' in data:
            packing_lists = {
                'name': data.get(f'packingLists[{j}].name'),
                'packing_list': request.FILES.get(f'packingLists[{j}].packing_list',None),
            }
            packing_list_data.append(packing_lists)
            j += 1
        
       

        with transaction.atomic():
            context = get_serializer_context_cache(request)
            sp_serializer = SalesPurchaseSerializer(data=sp_data, context=context)
            if sp_serializer.is_valid():
                sp = sp_serializer.save(created_by=request.user)
            else:
                return Response(sp_serializer.errors, status=status.HTTP_400_BAD_REQUEST)
            
            if sp_products_data:
                try: 
                    sp_products = [SalesPurchaseProduct(**item, sp=sp) for item in sp_products_data]
                    SalesPurchaseProduct.objects.bulk_create(sp_products)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
            
            if sp_extra_charges_data:
                try: 
                    sp_extras = [SalesPurchaseExtraCharge(**item, sp=sp) for item in sp_extra_charges_data]
                    SalesPurchaseExtraCharge.objects.bulk_create(sp_extras)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
                
            if packing_list_data:
                try:
                    packings = [PackingList(**item, sp=sp) for item in packing_list_data]
                    PackingList.objects.bulk_create(packings)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
            
            
           
            if sp_products_data:
                pending_products_qs = TradePending.objects.filter(
                    trn=sp.trn.id,
                    trade_type=sp.trn.trade_type
                )
                pending_map = {
                    (p.product_code or '').replace('\xa0', ' ').strip().lower(): p for p in pending_products_qs
                }
                for product in sp_products:
                    prod_code_key = (product.product_code or '').replace('\xa0', ' ').strip().lower()
                    pending_product = pending_map.get(prod_code_key)
                    if pending_product:
                        pending_product.balance_qty = float(pending_product.balance_qty) - float(product.bl_qty)
                        pending_product.save()

            if notified_user_ids:


                sp.notified_users.add(*notified_user_ids)


            custom_msg = request.data.get('notification_message')
            NotificationService.notify_users_explicit(
                actor=actor,
                notified_user_ids=notified_user_ids,
                verb=f"SalesPurchase Created for {sp.trn.trn}", 
                message=custom_msg if custom_msg else f"You have been assigned to SalesPurchase {sp.invoice_number if sp.invoice_number else sp.id} by {request.user.name if hasattr(request.user, 'name') else 'System'}",
                target_url=f"/sales-purchases"
            )
            
            NotificationService.notify_all_general(
                actor=request.user if hasattr(request, 'user') and request.user.is_authenticated else None,
                verb=f"New SalesPurchase for {sp.trn.trn}",
                message=f"SalesPurchase {sp.invoice_number if sp.invoice_number else sp.id} was created.",
                target_url=f"/sales-purchases"
            )

        sp_fresh = get_authorized_queryset(request, SalesPurchase.objects.all()).select_related('trn').prefetch_related(
            'sp_product', 'sp_extra_charges', 'packinglist_set', 'invoice_set', 'coa_set', 'bl_copy_set'
        ).get(pk=sp.pk)
        sp_response_serializer = SalesPurchaseSerializer(sp_fresh, context=context)
        return Response(sp_response_serializer.data, status=status.HTTP_201_CREATED)
    
    def put(self, request, *args, **kwargs):
        pk = kwargs.get('pk')
        data = request.data
        
        try:
            sp = get_authorized_queryset(request, SalesPurchase.objects.all()).select_related('trn').get(pk=pk)
        except SalesPurchase.DoesNotExist:
            return Response({'error': 'SalesPurchase not found'}, status=status.HTTP_404_NOT_FOUND)

        notified_users = request.data.getlist('notifiedUsers[]') if hasattr(request.data, 'getlist') else request.data.get('notifiedUsers[]', [])
        notified_user_ids = list(map(int, notified_users)) if notified_users else []

        # Prepare trade data separately
        sp_data = {
            'trn': data.get('trn'),
            'invoice_date': data.get('invoice_date'),
            'invoice_number': data.get('invoice_number'),
            'invoice_amount': data.get('invoice_amount'),
            # 'commission_value': data.get('commission_value'),
            'bl_number': data.get('bl_number'),
            # 'bl_qty': data.get('bl_qty'),
            'bl_fees': data.get('bl_fees'),
            'bl_collection_cost': data.get('bl_collection_cost'),
            'bl_date': data.get('bl_date'),
            # 'total_packing_cost': data.get('total_packing_cost'),
            # 'packaging_supplier': data.get('packaging_supplier'),
            # 'logistic_supplier': data.get('logistic_supplier'),
            # 'batch_number': data.get('batch_number'),
            # 'production_date': data.get('production_date'),
            'logistic_cost': data.get('logistic_cost'),
            'logistic_cost_due_date': data.get('logistic_cost_due_date'),
            'liner': data.get('liner'),
            'pod': data.get('pod'),
            'pol': data.get('pol'),
            'etd': data.get('etd'),
            'eta': data.get('eta'),
            'shipment_status': data.get('shipment_status'),
            'remarks': data.get('remarks')
        }

        sp_products_data = []
        sp_extra_charges_data = []
        packing_list_data = []
       
        h = 0
        while f'salesPurchaseProducts[{h}].product_name' in data:
            sp_product = {
                'product_name': data.get(f'salesPurchaseProducts[{h}].product_name'),
                'hs_code': data.get(f'salesPurchaseProducts[{h}].hs_code'),  
                'tolerance': data.get(f'salesPurchaseProducts[{h}].tolerance'),  
                'batch_number': data.get(f'salesPurchaseProducts[{h}].batch_number'),  
                'production_date': data.get(f'salesPurchaseProducts[{h}].production_date'),  
                'bl_qty': data.get(f'salesPurchaseProducts[{h}].bl_qty'),  
                'pending_qty': data.get(f'salesPurchaseProducts[{h}].pending_qty'),  
                'trade_qty_unit': data.get(f'salesPurchaseProducts[{h}].trade_qty_unit'),  
                'bl_value': data.get(f'salesPurchaseProducts[{h}].bl_value'),  
                'product_code': data.get(f'salesPurchaseProducts[{h}].product_code'), 
                'selected_currency_rate': data.get(f'salesPurchaseProducts[{h}].selected_currency_rate'),  
                'rate_in_usd': data.get(f'salesPurchaseProducts[{h}].rate_in_usd'), 
                'logistic': data.get(f'salesPurchaseProducts[{h}].logistic'), 
            }
            sp_products_data.append(sp_product)
            h += 1

        i = 0
        while f'extraCharges[{i}].name' in data:
            sp_extras = {
                'name': data.get(f'extraCharges[{i}].name'),
                'charge': data.get(f'extraCharges[{i}].charge'),  # Handle binary data as needed
            }
            sp_extra_charges_data.append(sp_extras)
            i += 1

        j = 0
        while f'packingLists[{j}].name' in data:
            doc_file = request.FILES.get(f'packingLists[{j}].packing_list',None)
            if not doc_file:
                existing_doc = PackingList.objects.filter(sp=sp, name=data.get(f'packingLists[{j}].name')).first()
                if existing_doc:
                    doc_file = existing_doc.packing_list  # retain existing file

            packing_lists = {
                'name': data.get(f'packingLists[{j}].name'),
                'packing_list': doc_file,
            }
            packing_list_data.append(packing_lists)
            j += 1
        
       
        with transaction.atomic():
            context = get_serializer_context_cache(request)
            spProducts=SalesPurchaseProduct.objects.filter(sp=sp)

            if sp.trn.trade_type.lower() in ["sales", "purchase"]:
                pending_qs = TradePending.objects.filter(trn=sp.trn.id, trade_type=sp.trn.trade_type)
                pending_map = {(p.product_code or '').replace('\xa0', ' ').strip().lower(): p for p in pending_qs}
                
                for product in spProducts:
                    try:
                        prod_code_key = (product.product_code or '').replace('\xa0', ' ').strip().lower()
                        existing_pending = pending_map.get(prod_code_key)
                        if existing_pending:
                            existing_pending.balance_qty = float(existing_pending.balance_qty) + float(product.bl_qty)
                            existing_pending.save()
                    except Exception as e:
                        print(f"Error updating Pending: {e}")
                        raise
                    try:
                        existing_inv = Inventory.objects.filter(product_name=product.product_name, batch_number=product.batch_number, production_date=product.production_date, unit=product.trade_qty_unit).first()
                        if existing_inv and sp.reviewed:
                            delta = float(product.bl_qty) if sp.trn.trade_type.lower() == "sales" else -float(product.bl_qty)
                            existing_inv.quantity = float(existing_inv.quantity) + delta
                            existing_inv.save()
                    except Exception as e:
                        print(f"Error updating or creating Inventory: {e}")
                        raise

            sp_serializer = SalesPurchaseSerializer(sp, data=sp_data, partial=True, context=context)
            if sp_serializer.is_valid():
                sp = sp_serializer.save()
            else:
                return Response(sp_serializer.errors, status=status.HTTP_400_BAD_REQUEST)

            
            if sp_products_data:
                # Clear existing trade products and add new ones
                SalesPurchaseProduct.objects.filter(sp=sp).delete()
               
                try:
                    sp_products = [SalesPurchaseProduct(**item, sp=sp) for item in sp_products_data]
                    SalesPurchaseProduct.objects.bulk_create(sp_products)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
           
            if sp_extra_charges_data:
                # Clear existing trade products and add new ones
                SalesPurchaseExtraCharge.objects.filter(sp=sp).delete()
               
                try:
                    sp_extras = [SalesPurchaseExtraCharge(**item, sp=sp) for item in sp_extra_charges_data]
                    SalesPurchaseExtraCharge.objects.bulk_create(sp_extras)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

            if packing_list_data:
                # Clear existing trade extra costs and add new ones
                PackingList.objects.filter(sp=sp).delete()
                try:
                    packings = [PackingList(**item, sp=sp) for item in packing_list_data]
                    PackingList.objects.bulk_create(packings)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
            
            salesPurchaseProducts=SalesPurchaseProduct.objects.filter(sp=sp)
            if sp.trn.trade_type.lower() in ["sales", "purchase"]:
                pending_qs = TradePending.objects.filter(trn=sp.trn.id, trade_type=sp.trn.trade_type)
                pending_map = {p.product_code: p for p in pending_qs}

                for product in salesPurchaseProducts:
                    try:
                        pending_product = pending_map.get(product.product_code)
                        if pending_product:
                            pending_product.balance_qty = float(pending_product.balance_qty) - float(product.bl_qty)
                            pending_product.save()
                    except Exception as e:
                        print(f"Error updating Pending: {e}")
                        raise
                    try:
                        if sp.reviewed:
                            existing_inv = Inventory.objects.filter(product_name=product.product_name, batch_number=product.batch_number, production_date=product.production_date, unit=product.trade_qty_unit).first()
                            delta = -float(product.bl_qty) if sp.trn.trade_type.lower() == "sales" else float(product.bl_qty)
                            if existing_inv:
                                existing_inv.quantity += delta
                                existing_inv.save()
                            else:
                                Inventory.objects.create(
                                    product_name=product.product_name,
                                    batch_number=product.batch_number,
                                    production_date=product.production_date,
                                    quantity=delta,
                                    unit=product.trade_qty_unit
                                )
                    except Exception as e:
                        print(f"Error updating or creating Inventory: {e}")
                        raise

            if notified_user_ids:


                sp.notified_users.add(*notified_user_ids)


            custom_msg = request.data.get('notification_message')
            NotificationService.notify_users_explicit(
                actor=actor,
                notified_user_ids=notified_user_ids,
                verb=f"SalesPurchase Updated for {sp.trn.trn}", 
                message=custom_msg if custom_msg else f"You have been assigned to updated SalesPurchase {sp.invoice_number if sp.invoice_number else sp.id} by {request.user.name if hasattr(request.user, 'name') else 'System'}",
                target_url=f"/sales-purchases"
            )
            
            NotificationService.notify_all_general(
                actor=request.user if hasattr(request, 'user') and request.user.is_authenticated else None,
                verb=f"SalesPurchase Updated for {sp.trn.trn}",
                message=f"SalesPurchase {sp.invoice_number if sp.invoice_number else sp.id} was updated.",
                target_url=f"/sales-purchases"
            )

        sp_fresh = get_authorized_queryset(request, SalesPurchase.objects.all()).select_related('trn').prefetch_related(
            'sp_product', 'sp_extra_charges', 'packinglist_set', 'invoice_set', 'coa_set', 'bl_copy_set'
        ).get(pk=sp.pk)
        sp_response_serializer = SalesPurchaseSerializer(sp_fresh, context=context)
        return Response(sp_response_serializer.data, status=status.HTTP_200_OK)

    def delete(self, request, *args, **kwargs):
        pk = kwargs.get('pk')

        try:
            sp = SalesPurchase.objects.get(pk=pk)
        except SalesPurchase.DoesNotExist:
            return Response({'error': 'SalesPurchase not found'}, status=status.HTTP_404_NOT_FOUND)

        if sp.reviewed:
            if not can_user_delete_approved(request.user, ['delete_salespurchase', 'delete_sales_purchases', 'delete_sp']):
                return Response(
                    {'error': 'Only Superuser or Manager2 with delete permission can delete reviewed Sales/Purchase records.'},
                    status=status.HTTP_403_FORBIDDEN
                )

        if PaymentFinance.objects.filter(sp=sp).exists():
            return Response(
                {'error': 'Cannot delete this Sales/Purchase record because it has associated Payment/Finance records.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        if PL.objects.filter(Q(sales_trn=sp) | Q(purchase_trn=sp)).exists():
            return Response(
                {'error': 'Cannot delete this Sales/Purchase record because it is referenced in Profit/Loss records.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        with transaction.atomic():
            salesPurchaseProducts=SalesPurchaseProduct.objects.filter(sp=sp)
           
            for product in salesPurchaseProducts:
                try:
                    # Check if a TradePending with the given product_code exists (with whitespace normalization)
                    clean_prod_code = (product.product_code or '').replace('\xa0', ' ').strip()
                    existing_pending = TradePending.objects.filter(trn=sp.trn.id, product_code=clean_prod_code, trade_type=sp.trn.trade_type).first()
                    if not existing_pending and clean_prod_code:
                        for cand in TradePending.objects.filter(trn=sp.trn.id, trade_type=sp.trn.trade_type):
                            if (cand.product_code or '').replace('\xa0', ' ').strip().lower() == clean_prod_code.lower():
                                existing_pending = cand
                                break
                    if existing_pending:
                        existing_pending.balance_qty = float(existing_pending.balance_qty) + float(product.bl_qty)
                        existing_pending.save()
                       
                except Exception as e:
                        # Handle specific exception for SalesProductTrace
                    print(f"Error updating SalesPending: {e}")
                    raise
                try:
                    existing_inv = Inventory.objects.filter(product_name=product.product_name,batch_number=product.batch_number,production_date=product.production_date,unit=product.trade_qty_unit).first()
                    if existing_inv:
                                # If it exists, update only the fields you want to update
                        if sp.trn.trade_type.lower()=='sales':  
                            existing_inv.quantity+= product.bl_qty
                        if sp.trn.trade_type.lower()=='purchase':
                            existing_inv.quantity-= product.bl_qty
                        existing_inv.save()
                except Exception as e:
                        # Handle specific exception for SalesProductTrace
                    print(f"Error updating or creating Inventory: {e}")
                    raise
                    
            # Delete related trade products and extra costs
            SalesPurchaseProduct.objects.filter(sp=sp).delete()
            SalesPurchaseExtraCharge.objects.filter(sp=sp).delete()
            PackingList.objects.filter(sp=sp).delete()
           
            sp.delete()

        return Response({'message': 'SalesPurchase deleted successfully'}, status=status.HTTP_204_NO_CONTENT)

class SalesPurchaseExtraChargeViewSet(viewsets.ModelViewSet):
    queryset = SalesPurchaseExtraCharge.objects.all()
    serializer_class = SalesPurchaseExtraChargeSerializer

class PackingListViewSet(viewsets.ModelViewSet):
    queryset = PackingList.objects.all()
    serializer_class = PackingListSerializer

class BL_CopyViewSet(viewsets.ModelViewSet):
    queryset = BL_Copy.objects.all()
    serializer_class = BL_CopySerializer

class InvoiceViewSet(viewsets.ModelViewSet):
    queryset = Invoice.objects.all()
    serializer_class = InvoiceSerializer

class COAViewSet(viewsets.ModelViewSet):
    queryset = COA.objects.all()
    serializer_class = COASerializer

class SalesPurchaseApprove(APIView):
    def get(self, request, *args, **kwargs):
        sp_id = kwargs.get('pk')
    
        if not sp_id:
            return Response({'detail': 'Sales/Purchase ID not provided.'}, status=status.HTTP_400_BAD_REQUEST)

        notified_users = request.GET.getlist('notifiedUsers[]')
        notified_user_ids = list(map(int, notified_users)) if notified_users else []

        try:
            with transaction.atomic():
                sp = SalesPurchase.objects.get(id=sp_id)
                sp.reviewed = True
                sp.save()
                
                actor = request.user if hasattr(request, 'user') and request.user.is_authenticated else None
                
                if notified_user_ids:

                
                    sp.notified_users.add(*notified_user_ids)

                
                custom_msg = request.GET.get('notification_message')
                NotificationService.notify_users_explicit(
                    actor=actor,
                    notified_user_ids=notified_user_ids,
                    verb=f"SalesPurchase Approved for {sp.trn.trn}",
                    message=custom_msg if custom_msg else f"You have been notified that Sales/Purchase {sp.sp_number if hasattr(sp, 'sp_number') else sp_id} has been approved.",
                    target_url=f"/sales-purchases"
                )

                NotificationService.notify_all_general(
                    actor=actor,
                    verb=f"SalesPurchase Approved for {sp.trn.trn}",
                    message=f"Sales/Purchase {sp.sp_number if hasattr(sp, 'sp_number') else sp_id} has been approved.",
                    target_url=f"/sales-purchases"
                )
                
                salesPurchaseProducts=SalesPurchaseProduct.objects.filter(sp=sp)
                if sp.trn.trade_type.lower() == "sales":
                    for product in salesPurchaseProducts:
                        try:
                            existing_inv = Inventory.objects.filter(product_name=product.product_name,batch_number=product.batch_number,production_date=product.production_date,unit=product.trade_qty_unit).first()
                            if existing_inv:
                                # If it exists, update only the fields you want to update
                                existing_inv.quantity-= product.bl_qty
                                existing_inv.save()
                            else:
                                # If it doesn't exist, create a new record with all fields
                                Inventory.objects.create(
                                product_name=product.product_name,
                                batch_number=product.batch_number,
                                production_date=product.production_date,    
                                quantity=0-float(product.bl_qty),
                                unit=product.trade_qty_unit
                                )
                        except Exception as e:
                            # Handle specific exception for SalesProductTrace
                            print(f"Error updating or creating Inventory: {e}")
                            raise

                if sp.trn.trade_type.lower() == "purchase":
                    for product in salesPurchaseProducts:
                        try:
                            existing_inv = Inventory.objects.filter(product_name=product.product_name,batch_number=product.batch_number,production_date=product.production_date,unit=product.trade_qty_unit).first()
                            if existing_inv:
                                # If it exists, update only the fields you want to update
                                existing_inv.quantity+= product.bl_qty
                                existing_inv.save()
                            else:
                                # If it doesn't exist, create a new record with all fields
                                Inventory.objects.create(
                                product_name=product.product_name,
                                batch_number=product.batch_number,
                                production_date=product.production_date,    
                                quantity=float(product.bl_qty),
                                unit=product.trade_qty_unit
                                )
                        except Exception as e:
                            # Handle specific exception for SalesProductTrace
                            print(f"Error updating or creating Inventory: {e}")
                            raise

                serializer = SalesPurchaseSerializer(sp)
                return Response(serializer.data, status=status.HTTP_200_OK)
        except SalesPurchase.DoesNotExist:
            return Response({'detail': 'Sales/Purchase not found.'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            return Response({'detail': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

class SalesPurchaseBLView(APIView):
    def get(self, request, *args, **kwargs):
        try:
            sp = SalesPurchase.objects.filter(trn__trade_type='Purchase',reviewed=True)
            serializer = SalesPurchaseSerializer(sp,many=True)
            return Response(serializer.data, status=status.HTTP_200_OK)
        except SalesPurchase.DoesNotExist:
            return Response({'detail': 'Sales/Purchase not found.'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            return Response({'detail': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

           
class PaymentFinanceView(APIView):
    filter_backends = [DjangoFilterBackend]
    filterset_class = PaymentFinanceFilter

    def get(self, request, *args, **kwargs):
        pf_id = kwargs.get('pk')  # URL parameter for trade ID
        
        if pf_id:  # If `pk` is provided, retrieve a specific trade
            try:
                pf = PaymentFinance.objects.get(id=pf_id)
            except PaymentFinance.DoesNotExist:
                return Response({'detail': 'PaymentFinance not found.'}, status=status.HTTP_404_NOT_FOUND)

            pf_serializer = PaymentFinanceSerializer(pf)
            charges = PFCharges.objects.filter(payment_finance=pf)
            tt_copies = TTCopy.objects.filter(payment_finance=pf)
           
            charges_serializer = PFChargesSerializer(charges, many=True)
            tt_copies_serializer = TTCopySerializer(tt_copies, many=True)
            
            response_data = pf_serializer.data
            response_data['pfCharges'] = charges_serializer.data
            response_data['ttCopies'] = tt_copies_serializer.data
            return Response(response_data)

        else:
            queryset = get_authorized_queryset(request, PaymentFinance.objects.all())
            filterset = PaymentFinanceFilter(request.GET, queryset=queryset)

            if not filterset.is_valid():
                return Response(filterset.errors, status=status.HTTP_400_BAD_REQUEST)

            if 'page' in request.query_params:
                paginator = TradeMgtPagination()
                page = paginator.paginate_queryset(filterset.qs, request)
                serializer = PaymentFinanceSerializer(page, many=True)
                return paginator.get_paginated_response(serializer.data)
            
            serializer = PaymentFinanceSerializer(filterset.qs, many=True)
            return Response(serializer.data)

    def post(self, request, *args, **kwargs):
        data = request.data
        notified_users = request.data.getlist('notifiedUsers[]') if hasattr(request.data, 'getlist') else request.data.get('notifiedUsers[]', [])
        notified_user_ids = list(map(int, notified_users)) if notified_users else []

        # Prepare trade data separately
        pf_data = {
            'sp': data.get('sp'),
            # 'balance_payment': data.get('balance_payment'),
            'balance_payment_received': data.get('balance_payment_received'),
            'balance_payment_made': data.get('balance_payment_made'),
            'balance_payment_date': data.get('balance_payment_date'),
            'advance_adjusted': data.get('advance_adjusted'),
            'net_due_in_this_trade': data.get('net_due_in_this_trade'),
            # 'payment_mode': data.get('payment_mode'),
            'status_of_payment': data.get('status_of_payment'),
            # 'logistic_cost': data.get('logistic_cost'),
            # 'commission_value': data.get('commission_value'),
            # 'bl_fee': data.get('bl_fee'),
            # 'bl_collection_cost': data.get('bl_collection_cost'),
            # 'shipment_status': data.get('shipment_status'),
            'release_docs': 'NA',
            'release_docs_date': 'NA',
            'remarks': data.get('remarks'),
            'date': data.get('date'),
        }

        charges_data = []
        tt_copies_data = []

        k = 0
        while f'pfCharges[{k}].name' in data:
            charge_data = {
                'name': data.get(f'pfCharges[{k}].name'),
                'charge': data.get(f'pfCharges[{k}].charge'),  # Handle binary data as needed
            }
            charges_data.append(charge_data)
            k += 1

        i = 0
        while f'ttCopies[{i}].name' in data:
            name = (data.get(f'ttCopies[{i}].name') or '').strip()
            tt_file = request.FILES.get(f'ttCopies[{i}].tt_copy') or data.get(f'ttCopies[{i}].tt_copy')
            if name and tt_file:
                tt_copy_data = {
                    'name': name,
                    'tt_copy': tt_file,
                }
                tt_copies_data.append(tt_copy_data)
            i += 1

        with transaction.atomic():
            # Prevent duplicate PaymentFinance for the same S&P.
            # Lock the S&P row so concurrent create requests for it are processed one at a time.
            sp_id = str(data.get('sp') or '').strip()
            if sp_id.isdigit():
                SalesPurchase.objects.select_for_update().filter(pk=int(sp_id)).first()
                if PaymentFinance.objects.filter(sp_id=int(sp_id)).exists():
                    return Response(
                        {'error': 'A Payment & Finance entry already exists for this TRN (S&P).'},
                        status=status.HTTP_400_BAD_REQUEST
                    )

            context = get_serializer_context_cache(request)
            pf_serializer = PaymentFinanceSerializer(data=pf_data, context=context)
            if pf_serializer.is_valid():
                pf = pf_serializer.save(created_by=request.user)
            else:
                return Response(pf_serializer.errors, status=status.HTTP_400_BAD_REQUEST)
            prepayment = PrePayment.objects.filter(trn=pf.sp.trn).first()
            if prepayment:
                prepayment.advance_amount-= pf.advance_adjusted
                prepayment.save()
            if charges_data:
                try:
                    
                    pf_charges = [PFCharges(**item, payment_finance=pf) for item in charges_data]
                    PFCharges.objects.bulk_create(pf_charges)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
            
            if tt_copies_data:
                try:
                    
                    tt_copies = [TTCopy(**item, payment_finance=pf) for item in tt_copies_data]
                    TTCopy.objects.bulk_create(tt_copies)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

            if notified_user_ids:


                pf.notified_users.add(*notified_user_ids)


            custom_msg = request.data.get('notification_message')
            NotificationService.notify_users_explicit(
                actor=actor,
                notified_user_ids=notified_user_ids,
                verb=f"PaymentFinance Created for {pf.sp.trn.trn}", 
                message=custom_msg if custom_msg else f"You have been assigned to PaymentFinance {pf.sp.invoice_number if pf.sp and pf.sp.invoice_number else pf.id} by {request.user.name if hasattr(request.user, 'name') else 'System'}",
                target_url=f"/payment-finances"
            )
            
            NotificationService.notify_all_general(
                actor=request.user if hasattr(request, 'user') and request.user.is_authenticated else None,
                verb=f"New PaymentFinance for {pf.sp.trn.trn}",
                message=f"PaymentFinance {pf.sp.invoice_number if pf.sp and pf.sp.invoice_number else pf.id} was created.",
                target_url=f"/payment-finances"
            )

        pf_fresh = get_authorized_queryset(request, PaymentFinance.objects.all()).select_related('sp', 'sp__trn').prefetch_related(
            'pf_charges', 'pf_ttcopy', 'sp__sp_product', 'sp__sp_extra_charges'
        ).get(pk=pf.pk)
        pf_response_serializer = PaymentFinanceSerializer(pf_fresh, context=context)
        return Response(pf_response_serializer.data, status=status.HTTP_201_CREATED)

    def put(self, request, *args, **kwargs):
        pk = kwargs.get('pk')
        data = request.data
        
        notified_users = request.data.getlist('notifiedUsers[]') if hasattr(request.data, 'getlist') else request.data.get('notifiedUsers[]', [])
        notified_user_ids = list(map(int, notified_users)) if notified_users else []

        try:
            pf = get_authorized_queryset(request, PaymentFinance.objects.all()).select_related('sp', 'sp__trn').get(pk=pk)
        except PaymentFinance.DoesNotExist:
            return Response({'error': 'PaymentFinance not found'}, status=status.HTTP_404_NOT_FOUND)

        # Prepare trade data separately
        pf_data = {
            'trn': data.get('trn'),
            # 'balance_payment': data.get('balance_payment'),
            'balance_payment_received': data.get('balance_payment_received'),
            'balance_payment_made': data.get('balance_payment_made'),
            'balance_payment_date': data.get('balance_payment_date'),
            'advance_adjusted': data.get('advance_adjusted'),
            'net_due_in_this_trade': data.get('net_due_in_this_trade'),
            # 'payment_mode': data.get('payment_mode'),
            'status_of_payment': data.get('status_of_payment'),
            # 'logistic_cost': data.get('logistic_cost'),
            # 'commission_value': data.get('commission_value'),
            # 'bl_fee': data.get('bl_fee'),
            # 'bl_collection_cost': data.get('bl_collection_cost'),
            # 'shipment_status': data.get('shipment_status'),
            'release_docs': data.get('release_docs'),
            'release_docs_date': data.get('release_docs_date'),
            'remarks': data.get('remarks'),
            'date': data.get('date'),
        }

        charges_data = []
        tt_copies_data = []

        k = 0
        while f'pfCharges[{k}].name' in data:
            charge_data = {
                'name': data.get(f'pfCharges[{k}].name'),
                'charge': data.get(f'pfCharges[{k}].charge'),  # Handle binary data as needed
            }
            charges_data.append(charge_data)
            k += 1

        i = 0
        while f'ttCopies[{i}].name' in data:
            name = (data.get(f'ttCopies[{i}].name') or '').strip()
            doc_file = request.FILES.get(f'ttCopies[{i}].tt_copy', None)
            if not doc_file:
                existing_doc = TTCopy.objects.filter(payment_finance=pf, name=name).first()
                if existing_doc:
                    doc_file = existing_doc.tt_copy  # retain existing file
            if name and doc_file:
                tt_copy_data = {
                    'name': name,
                    'tt_copy': doc_file,  # Handle binary data as needed
                }
                tt_copies_data.append(tt_copy_data)
            i += 1
       
        with transaction.atomic():
            context = get_serializer_context_cache(request)
            prepayment = PrePayment.objects.filter(trn=pf.sp.trn).first()
            if prepayment:
                prepayment.advance_amount+= pf.advance_adjusted
                prepayment.save()

            pf_serializer = PaymentFinanceSerializer(pf, data=pf_data, partial=True, context=context)
            if pf_serializer.is_valid():
                pf = pf_serializer.save()
            else:
                return Response(pf_serializer.errors, status=status.HTTP_400_BAD_REQUEST)

            if prepayment:
                prepayment.advance_amount-= pf.advance_adjusted
                prepayment.save()
                
            if charges_data:
                # Clear existing trade products and add new ones
                PFCharges.objects.filter(payment_finance=pf).delete()
                try:
                    
                    pf_charges = [PFCharges(**item, payment_finance=pf) for item in charges_data]
                    PFCharges.objects.bulk_create(pf_charges)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
           
            if tt_copies_data:
                # Clear existing trade products and add new ones
                TTCopy.objects.filter(payment_finance=pf).delete()
               
                try:
                    tt_copies = [TTCopy(**item, payment_finance=pf) for item in tt_copies_data]
                    TTCopy.objects.bulk_create(tt_copies)
                except Exception as e:
                    return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

            if notified_user_ids:


                pf.notified_users.add(*notified_user_ids)


            custom_msg = request.data.get('notification_message')
            NotificationService.notify_users_explicit(
                actor=actor,
                notified_user_ids=notified_user_ids,
                verb=f"PaymentFinance Updated for {pf.sp.trn.trn}", 
                message=custom_msg if custom_msg else f"You have been assigned to updated PaymentFinance {pf.sp.invoice_number if pf.sp and pf.sp.invoice_number else pf.id} by {request.user.name if hasattr(request.user, 'name') else 'System'}",
                target_url=f"/payment-finances"
            )
            
            NotificationService.notify_all_general(
                actor=request.user if hasattr(request, 'user') and request.user.is_authenticated else None,
                verb=f"PaymentFinance Updated for {pf.sp.trn.trn}",
                message=f"PaymentFinance {pf.sp.invoice_number if pf.sp and pf.sp.invoice_number else pf.id} was updated.",
                target_url=f"/payment-finances"
            )

        pf_fresh = get_authorized_queryset(request, PaymentFinance.objects.all()).select_related('sp', 'sp__trn').prefetch_related(
            'pf_charges', 'pf_ttcopy', 'sp__sp_product', 'sp__sp_extra_charges'
        ).get(pk=pf.pk)
        pf_response_serializer = PaymentFinanceSerializer(pf_fresh, context=context)
        return Response(pf_response_serializer.data, status=status.HTTP_200_OK)

    def delete(self, request, *args, **kwargs):
        pk = kwargs.get('pk')

        try:
            pf = PaymentFinance.objects.get(pk=pk)
        except PaymentFinance.DoesNotExist:
            return Response({'error': 'PaymentFinance not found'}, status=status.HTTP_404_NOT_FOUND)

        if pf.reviewed:
            if not can_user_delete_approved(request.user, ['delete_paymentfinance', 'delete_payment_finance', 'delete_pf']):
                return Response(
                    {'error': 'Only Superuser or Manager2 with delete permission can delete reviewed Payment/Finance records.'},
                    status=status.HTTP_403_FORBIDDEN
                )

        if PL.objects.filter(Q(sales_trn=pf.sp) | Q(purchase_trn=pf.sp)).exists():
            return Response(
                {'error': 'Cannot delete this Payment/Finance record because its Sales/Purchase is referenced in Profit/Loss records.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        with transaction.atomic():
            # Delete related trade products and extra costs
            PFCharges.objects.filter(payment_finance=pf).delete()
            TTCopy.objects.filter(payment_finance=pf).delete()
            prepayment = PrePayment.objects.filter(trn=pf.sp.trn).first()
            if prepayment:
                prepayment.advance_amount+= pf.advance_adjusted
                prepayment.save()

            pf.delete()

        return Response({'message': 'PaymentFinance deleted successfully'}, status=status.HTTP_204_NO_CONTENT)

class TTCopyViewSet(viewsets.ModelViewSet):
    queryset = TTCopy.objects.all()
    serializer_class = TTCopySerializer

class PFChargesViewSet(viewsets.ModelViewSet):
    queryset = PFCharges.objects.all()
    serializer_class = PFChargesSerializer

class PFReview(APIView):
    def get(self, request, *args, **kwargs):
        pf_id = kwargs.get('pk')
    
        if not pf_id:
            return Response({'detail': 'Paymnet/Finance ID not provided.'}, status=status.HTTP_400_BAD_REQUEST)

        notified_users = request.GET.getlist('notifiedUsers[]')
        notified_user_ids = list(map(int, notified_users)) if notified_users else []

        try:
            with transaction.atomic():
                pf = PaymentFinance.objects.get(id=pf_id)
                pf.reviewed = True
                pf.save()
                
                actor = request.user if hasattr(request, 'user') and request.user.is_authenticated else None
                
                if notified_user_ids and hasattr(pf, 'notified_users'):

                
                    pf.notified_users.add(*notified_user_ids)

                
                custom_msg = request.GET.get('notification_message')
                NotificationService.notify_users_explicit(
                    actor=actor,
                    notified_user_ids=notified_user_ids,
                    verb=f"Payment/Finance Reviewed for {pf.sp.trn.trn}",
                    message=custom_msg if custom_msg else f"You have been notified that Payment/Finance record has been reviewed.",
                    target_url=f"/payment-finance"
                )

                NotificationService.notify_all_general(
                    actor=actor,
                    verb=f"Payment/Finance Reviewed for {pf.sp.trn.trn}",
                    message=f"Payment/Finance record has been reviewed.",
                    target_url=f"/payment-finance"
                )
                
                serializer = PaymentFinanceSerializer(pf)
                return Response(serializer.data, status=status.HTTP_200_OK)
        except PaymentFinance.DoesNotExist:
            return Response({'detail': 'Paymnet/Finance not found.'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            return Response({'detail': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)    

class KycDocumentViewSet(viewsets.ModelViewSet):
    queryset = KycDocument.objects.all()
    serializer_class = KycDocumentSerializer

class KycViewSet(HierarchicalSecurityMixin, viewsets.ModelViewSet):
    queryset = Kyc.objects.prefetch_related('bank_details', 'documents', 'notified_users').all()
    serializer_class = KycSerializer
    parser_classes = (MultiPartParser, FormParser, JSONParser)
    filter_backends = [DjangoFilterBackend]
    filterset_class = KycFilter

    def _extract_notified_user_ids(self, request):
        notified_users = request.data.getlist('notifiedUsers[]') if hasattr(request.data, 'getlist') else request.data.get('notifiedUsers[]', [])
        if not notified_users:
            notified_users = request.data.get('notifiedUsers', [])
        if not notified_users:
            notified_users = request.data.get('notified_users', [])
        return [int(x) for x in notified_users if str(x).strip().isdigit()]

    def _save_uploaded_documents(self, kyc, request):
        # 1. Indexed documents (documents[0].file, documents[0].name)
        i = 0
        while f'documents[{i}].file' in request.FILES or f'documents[{i}].name' in request.data:
            doc_file = request.FILES.get(f'documents[{i}].file')
            doc_name = (request.data.get(f'documents[{i}].name') or '').strip()
            if doc_file:
                if not doc_name:
                    doc_name = doc_file.name
                KycDocument.objects.create(kyc=kyc, name=doc_name, file=doc_file)
            i += 1

        # 2. List-style files ('files' or 'documents')
        file_list = request.FILES.getlist('files') or request.FILES.getlist('documents')
        name_list = request.data.getlist('document_names') if hasattr(request.data, 'getlist') else request.data.get('document_names', [])
        for idx, doc_file in enumerate(file_list):
            doc_name = name_list[idx].strip() if idx < len(name_list) and name_list[idx] else doc_file.name
            KycDocument.objects.create(kyc=kyc, name=doc_name, file=doc_file)

    def perform_create(self, serializer):
        user = self.request.user if hasattr(self.request, 'user') and self.request.user.is_authenticated else None
        if user and not serializer.validated_data.get('created_by'):
            serializer.save(created_by=user)
        else:
            serializer.save()
        kyc = serializer.instance
        self._save_uploaded_documents(kyc, self.request)
        notified_user_ids = self._extract_notified_user_ids(self.request)
        if notified_user_ids:
            kyc.notified_users.set(notified_user_ids)
            actor = self.request.user if hasattr(self.request, 'user') and self.request.user.is_authenticated else None
            user_name = actor.name if actor and hasattr(actor, 'name') else 'System'
            custom_msg = self.request.data.get('notification_message')
            NotificationService.notify_users_explicit(
                actor=actor,
                notified_user_ids=notified_user_ids,
                verb="New KYC Created",
                message=custom_msg if custom_msg else f"KYC for {kyc.name} has been created by {user_name}.",
                target_url="/kyc"
            )
            NotificationService.notify_all_general(
                actor=actor,
                verb="New KYC Created",
                message=f"KYC for {kyc.name} was created.",
                target_url="/kyc"
            )

    def perform_update(self, serializer):
        super().perform_update(serializer)
        kyc = serializer.instance
        self._save_uploaded_documents(kyc, self.request)
        notified_user_ids = self._extract_notified_user_ids(self.request)
        if notified_user_ids:
            kyc.notified_users.set(notified_user_ids)
            actor = self.request.user if hasattr(self.request, 'user') and self.request.user.is_authenticated else None
            user_name = actor.name if actor and hasattr(actor, 'name') else 'System'
            custom_msg = self.request.data.get('notification_message')
            NotificationService.notify_users_explicit(
                actor=actor,
                notified_user_ids=notified_user_ids,
                verb="KYC Updated",
                message=custom_msg if custom_msg else f"KYC for {kyc.name} has been updated by {user_name}.",
                target_url="/kyc"
            )

    @action(detail=True, methods=['post'], url_path='upload-documents')
    def upload_documents(self, request, pk=None):
        kyc = self.get_object()
        self._save_uploaded_documents(kyc, request)
        serializer = self.get_serializer(kyc)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['delete'], url_path='documents/(?P<doc_id>[^/.]+)')
    def delete_document(self, request, pk=None, doc_id=None):
        try:
            kyc = self.get_object()
            doc = kyc.documents.get(id=doc_id)
            doc.delete()
            return Response({'detail': 'Document deleted successfully.'}, status=status.HTTP_200_OK)
        except KycDocument.DoesNotExist:
            return Response({'detail': 'Document not found.'}, status=status.HTTP_404_NOT_FOUND)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if Trade.objects.filter(customer_company_name=str(instance.id)).exists() or TradeProduct.objects.filter(packaging_supplier=str(instance.id)).exists():
            return Response(
                {"detail": "Cannot delete this KYC record because it is associated with existing trades or trade products."},
                status=status.HTTP_400_BAD_REQUEST
            )
        self.perform_destroy(instance)
        return Response(status=status.HTTP_204_NO_CONTENT)

class KycApproveOneView(APIView):
    def get(self, request, *args, **kwargs):
        if not request.user or not request.user.is_authenticated:
            return Response({'detail': 'Authentication required.'}, status=status.HTTP_401_UNAUTHORIZED)

        if not (request.user.is_superuser or request.user.permissions.filter(code__in=['approve1_kyc', 'approve_kyc_1']).exists()):
            return Response({'detail': 'You do not have permission to approve KYC Level 1.'}, status=status.HTTP_403_FORBIDDEN)

        kyc_id = kwargs.get('pk')
    
        if not kyc_id:
            return Response({'detail': 'Kyc ID not provided.'}, status=status.HTTP_400_BAD_REQUEST)
            
        notified_users = request.GET.getlist('notifiedUsers[]')
        notified_user_ids = list(map(int, notified_users)) if notified_users else []

        try:
            with transaction.atomic():
                kyc = Kyc.objects.get(id=kyc_id)

                kyc.approve1 = True
                kyc.save()
                
                if notified_user_ids:
                    kyc.notified_users.add(*notified_user_ids)

                actor = request.user if hasattr(request, 'user') and request.user.is_authenticated else None
                
                custom_msg = request.GET.get('notification_message')
                NotificationService.notify_users_explicit(
                    actor=actor,
                    notified_user_ids=notified_user_ids,
                    verb="KYC Level 1 Approved",
                    message=custom_msg if custom_msg else f"You have been notified that KYC Level 1 has been approved.",
                    target_url=f"/kyc"
                )

                NotificationService.notify_all_general(
                    actor=actor,
                    verb="KYC Level 1 Approved",
                    message=f"KYC {kyc.kyc_number if hasattr(kyc, 'kyc_number') else kyc_id} Level 1 has been approved.",
                    target_url=f"/kyc"
                )

                serializer = KycSerializer(kyc)
                return Response(serializer.data, status=status.HTTP_200_OK)
        except Kyc.DoesNotExist:
            return Response({'detail': 'Kyc not found.'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            return Response({'detail': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

class KycApproveTwoView(APIView):
    def get(self, request, *args, **kwargs):
        if not request.user or not request.user.is_authenticated:
            return Response({'detail': 'Authentication required.'}, status=status.HTTP_401_UNAUTHORIZED)

        if not (request.user.is_superuser or request.user.permissions.filter(code__in=['approve2_kyc', 'approve_kyc_2']).exists()):
            return Response({'detail': 'You do not have permission to approve KYC Level 2.'}, status=status.HTTP_403_FORBIDDEN)

        kyc_id = kwargs.get('pk')
    
        if not kyc_id:
            return Response({'detail': 'Kyc ID not provided.'}, status=status.HTTP_400_BAD_REQUEST)

        notified_users = request.GET.getlist('notifiedUsers[]')
        notified_user_ids = list(map(int, notified_users)) if notified_users else []

        try:
            with transaction.atomic():
                kyc = Kyc.objects.get(id=kyc_id)

                kyc.approve2 = True
                kyc.save()
                
                if notified_user_ids:
                    kyc.notified_users.add(*notified_user_ids)

                actor = request.user if hasattr(request, 'user') and request.user.is_authenticated else None
                
                custom_msg = request.GET.get('notification_message')
                NotificationService.notify_users_explicit(
                    actor=actor,
                    notified_user_ids=notified_user_ids,
                    verb="KYC Level 2 Approved",
                    message=custom_msg if custom_msg else f"You have been notified that KYC Level 2 has been approved.",
                    target_url=f"/kyc"
                )

                NotificationService.notify_all_general(
                    actor=actor,
                    verb="KYC Level 2 Approved",
                    message=f"KYC {kyc.kyc_number if hasattr(kyc, 'kyc_number') else kyc_id} Level 2 has been approved.",
                    target_url=f"/kyc"
                )

                serializer = KycSerializer(kyc)
                return Response(serializer.data, status=status.HTTP_200_OK)
        except Kyc.DoesNotExist:
            return Response({'detail': 'Kyc not found.'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            return Response({'detail': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)



class TradeProductTraceViewSet(viewsets.ModelViewSet):
    queryset = TradeProductTrace.objects.all()
    serializer_class = TradeProductTraceSerializer
    filter_backends = [DjangoFilterBackend]
    filterset_class = TradeProductTraceFilter

    def destroy(self, request, *args, **kwargs):
        if not can_user_delete_system_record(request.user, ['delete_sales_product_trace', 'delete_purchase_product_trace', 'delete_trade_product_trace', 'delete_product_trace']):
            return Response(
                {'detail': 'Only Superuser or Manager2 with delete permission can delete Product Trace records.'},
                status=status.HTTP_403_FORBIDDEN
            )
        return super().destroy(request, *args, **kwargs)

class TradeProductRefViewSet(viewsets.ModelViewSet):
    queryset = TradeProductRef.objects.all()
    serializer_class = TradeProductRefSerializer
    filter_backends = [DjangoFilterBackend]
    filterset_class = TradeProductRefFilter

    def destroy(self, request, *args, **kwargs):
        if not can_user_delete_system_record(request.user, ['delete_trade_product_ref', 'delete_product_reference', 'delete_product_ref']):
            return Response(
                {'detail': 'Only Superuser or Manager2 with delete permission can delete Product Reference records.'},
                status=status.HTTP_403_FORBIDDEN
            )
        return super().destroy(request, *args, **kwargs)
   
class TradePendingViewSet(HierarchicalSecurityMixin, viewsets.ModelViewSet):
    queryset = TradePending.objects.all()
    serializer_class = TradePendingSerializer
    filter_backends = [DjangoFilterBackend]
    filterset_class = TradePendingFilter

    def destroy(self, request, *args, **kwargs):
        if not can_user_delete_system_record(request.user, ['delete_purchase_pending', 'delete_trade_pending', 'delete_pending']):
            return Response(
                {'detail': 'Only Superuser or Manager2 with delete permission can delete Purchase Pending records.'},
                status=status.HTTP_403_FORBIDDEN
            )
        return super().destroy(request, *args, **kwargs)

class SalesPendingViewSet(viewsets.ModelViewSet):
    queryset = TradePending.objects.all()
    serializer_class = SalesPendingSerializer

    def destroy(self, request, *args, **kwargs):
        if not can_user_delete_system_record(request.user, ['delete_sales_pending', 'delete_trade_pending', 'delete_pending']):
            return Response(
                {'detail': 'Only Superuser or Manager2 with delete permission can delete Sales Pending records.'},
                status=status.HTTP_403_FORBIDDEN
            )
        return super().destroy(request, *args, **kwargs)



class CompanyViewSet(viewsets.ModelViewSet):
    queryset = Company.objects.all()
    serializer_class = CompanySerializer

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if Trade.objects.filter(company=str(instance.id)).exists():
            return Response(
                {"detail": "Cannot delete this company because it is associated with existing trades."},
                status=status.HTTP_400_BAD_REQUEST
            )
        self.perform_destroy(instance)
        return Response(status=status.HTTP_204_NO_CONTENT)

class BankViewSet(viewsets.ModelViewSet):
    queryset = Bank.objects.all()
    serializer_class = BankSerializer

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if Trade.objects.filter(bank_name_address=str(instance.id)).exists():
            return Response(
                {"detail": "Cannot delete this bank because it is associated with existing trades."},
                status=status.HTTP_400_BAD_REQUEST
            )
        self.perform_destroy(instance)
        return Response(status=status.HTTP_204_NO_CONTENT)

class UnitViewSet(viewsets.ModelViewSet):
    queryset = Unit.objects.all()
    serializer_class = UnitSerializer

class NextCounterView(APIView):
    def get(self, request, company_id):
        try:
            # Fetch the company by ID
            company = Company.objects.get(pk=company_id)
            # Get the next counter value
            next_counter = company.get_next_counter()
            return Response({'next_counter': next_counter}, status=status.HTTP_200_OK)
        except Company.DoesNotExist:
            return Response({'error': 'Company not found'}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            return Response({'error': str(e)}, status=500)

class PrintView(APIView):
    
    def get(self, request, *args, **kwargs):
        trade_id = kwargs.get('pk')  # URL parameter for trade ID
        
        if trade_id:  # If `pk` is provided, retrieve a specific trade
            try:
                trade = Trade.objects.get(id=trade_id)
            except Trade.DoesNotExist:
                return Response({'detail': 'Trade not found.'}, status=status.HTTP_404_NOT_FOUND)

            trade_serializer = PrintSerializer(trade)
            trade_products = TradeProduct.objects.filter(trade=trade)
            trade_extra_costs = TradeExtraCost.objects.filter(trade=trade)

            trade_products_serializer = TradeProductSerializer(trade_products, many=True)
            trade_extra_costs_serializer = TradeExtraCostSerializer(trade_extra_costs, many=True)

            response_data = trade_serializer.data

            # Check downstream constraints for total_contract_qty editing
            has_pre_sp = PreSalePurchase.objects.filter(trn=trade).exists()
            has_sp = SalesPurchase.objects.filter(trn=trade).exists()

            products_data = list(trade_products_serializer.data)
            for prod in products_data:
                clean_code = (prod.get('product_code') or '').replace('\xa0', ' ').strip()
                other_trades = TradeProduct.objects.filter(
                    product_code=clean_code,
                    trade__trade_type=trade.trade_type
                ).exclude(trade=trade).exclude(trade__trade_category__icontains='cancel').select_related('trade')

                if has_pre_sp:
                    prod['can_edit_total_contract_qty'] = False
                    prod['contract_qty_lock_reason'] = "Cannot update Total Contract Qty: A Pre-Sale/Purchase record already exists for this trade."
                elif has_sp:
                    prod['can_edit_total_contract_qty'] = False
                    prod['contract_qty_lock_reason'] = "Cannot update Total Contract Qty: A Sales/Purchase record already exists for this trade."
                elif other_trades.exists():
                    other_trns = ", ".join(list(other_trades.values_list('trade__trn', flat=True).distinct()[:3]))
                    prod['can_edit_total_contract_qty'] = False
                    prod['contract_qty_lock_reason'] = f"Cannot update Total Contract Qty: Another trade ({other_trns}) already exists for this product code."
                else:
                    prod['can_edit_total_contract_qty'] = True
                    prod['contract_qty_lock_reason'] = ""

            response_data['tradeProducts'] = products_data
            response_data['tradeExtraCosts'] = trade_extra_costs_serializer.data

            return Response(response_data)

        else:  # If `pk` is not provided, list all trades
            trades = Trade.objects.all()
            serializer = PrintSerializer(trades, many=True)
            return Response(serializer.data)
            

class PrePayView(APIView):
    def get(self, request, *args, **kwargs):
        trade_id = kwargs.get('pk')  # URL parameter for trade ID
        
        if trade_id:  # If `pk` is provided, retrieve a specific trade
            try:
                trade = Trade.objects.get(id=trade_id)
            except Trade.DoesNotExist:
                return Response({'detail': 'Trade not found.'}, status=status.HTTP_404_NOT_FOUND)

            trade_serializer = PrePaySerializer(trade)
            response_data = trade_serializer.data
            return Response(response_data)
        else:  # If `pk` is not provided, list all trades
            trades = Trade.objects.all()
            serializer = PrePaySerializer(trades, many=True)
            return Response(serializer.data)

class SPView(APIView):
    def get(self, request, *args, **kwargs):
        trade_id = kwargs.get('pk')  # URL parameter for trade ID
        
        if trade_id:  # If `pk` is provided, retrieve a specific trade
            try:
                trade = Trade.objects.get(id=trade_id)
            except Trade.DoesNotExist:
                return Response({'detail': 'Trade not found.'}, status=status.HTTP_404_NOT_FOUND)

            trade_serializer = SPSerializer(trade)
            response_data = trade_serializer.data
            return Response(response_data)
        else:  # If `pk` is not provided, list all trades
            trades = Trade.objects.all()
            serializer = SPSerializer(trades, many=True)
            return Response(serializer.data)

class PFView(APIView):
    def get(self, request, *args, **kwargs):
        trade_id = kwargs.get('pk')  # URL parameter for trade ID
        
        if trade_id:  # If `pk` is provided, retrieve a specific trade
            try:
                trade = Trade.objects.get(id=trade_id)
            except Trade.DoesNotExist:
                return Response({'detail': 'Trade not found.'}, status=status.HTTP_404_NOT_FOUND)

            trade_serializer = PFSerializer(trade)
            response_data = trade_serializer.data
            return Response(response_data)
        else:  # If `pk` is not provided, list all trades
            trades = Trade.objects.all()
            serializer = PFSerializer(trades, many=True)
            return Response(serializer.data)

class InventoryViewSet(viewsets.ModelViewSet):
    queryset = Inventory.objects.exclude(quantity=0)
    serializer_class = InventorySerializer

    def destroy(self, request, *args, **kwargs):
        if not can_user_delete_system_record(request.user, ['delete_inventory']):
            return Response(
                {'detail': 'Only Superuser or Manager2 with delete permission can delete Inventory records.'},
                status=status.HTTP_403_FORBIDDEN
            )
        return super().destroy(request, *args, **kwargs)


class ProductNameViewSet(viewsets.ModelViewSet):
    queryset = ProductName.objects.all()
    serializer_class = ProductNameSerializer

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if TradeProduct.objects.filter(product_name=str(instance.id)).exists():
            return Response(
                {"detail": "Cannot delete this product name because it is associated with existing trade products."},
                status=status.HTTP_400_BAD_REQUEST
            )
        self.perform_destroy(instance)
        return Response(status=status.HTTP_204_NO_CONTENT)

class ShipmentSizeViewSet(viewsets.ModelViewSet):
    queryset = ShipmentSize.objects.all()
    serializer_class = ShipmentSizeSerializer

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if TradeProduct.objects.filter(container_shipment_size=str(instance.id)).exists():
            return Response(
                {"detail": "Cannot delete this shipment size because it is associated with existing trade products."},
                status=status.HTTP_400_BAD_REQUEST
            )
        self.perform_destroy(instance)
        return Response(status=status.HTTP_204_NO_CONTENT)

class CurrencyViewSet(viewsets.ModelViewSet):
    queryset = Currency.objects.all()
    serializer_class = CurrencySerializer

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if Trade.objects.filter(currency_selection=str(instance.id)).exists():
            return Response(
                {"detail": "Cannot delete this currency because it is associated with existing trades."},
                status=status.HTTP_400_BAD_REQUEST
            )
        self.perform_destroy(instance)
        return Response(status=status.HTTP_204_NO_CONTENT)

class PackingViewSet(viewsets.ModelViewSet):
    queryset = Packing.objects.all()
    serializer_class = PackingSerializer

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if TradeProduct.objects.filter(mode_of_packing=str(instance.id)).exists():
            return Response(
                {"detail": "Cannot delete this packing mode because it is associated with existing trade products."},
                status=status.HTTP_400_BAD_REQUEST
            )
        self.perform_destroy(instance)
        return Response(status=status.HTTP_204_NO_CONTENT)


class RefBalanceView(APIView):   
    def get(self, request, *args, **kwargs):
        ref_trn = request.query_params.get('trn')
        product_code = request.query_params.get('ref_product_code')
        trade_type = request.query_params.get('trade_type')
        current_trade_id = request.query_params.get('current_trade_id')
        try:
            balance = 'NA'
            parent_product = TradeProduct.objects.filter(
                trade__trn=ref_trn,
                product_code=product_code,
                trade__trade_type=negate_trade_type(trade_type)
            ).exclude(trade__trade_category__icontains='cancel').first()
            
            if parent_product:
                consumed_query = TradeProduct.objects.filter(
                    ref_trn=ref_trn,
                    ref_product_code=product_code,
                    trade__trade_type=trade_type
                ).exclude(trade__trade_category__icontains='cancel')
                if current_trade_id and current_trade_id not in ['undefined', 'null', '']:
                    consumed_query = consumed_query.exclude(trade_id=current_trade_id)
                    
                consumed_qty = consumed_query.aggregate(total=models.Sum('trade_qty'))['total'] or 0.0
                balance = round(float(parent_product.trade_qty) - float(consumed_qty), 4)
                    
        except Exception as e:
            return Response({'ref_balance': 'NA'})

        return Response({'ref_balance': balance})


class RefProductCodeView(APIView):
    def get(self, request, *args, **kwargs):
        trade_type = request.query_params.get('trade_type')
        queryset = TradeProductRef.objects.filter(trade_type=negate_trade_type(trade_type))

        if not queryset.exists():
            return Response([])

        serializer = TradeProductRefSerializer(queryset, many=True)
        return Response(serializer.data)

      
class ProfitLossViewSet(HierarchicalSecurityMixin, viewsets.ModelViewSet):
    queryset = PL.objects.all()
    serializer_class = ProfitLossSerializer
    filter_backends = [DjangoFilterBackend]
    filterset_class = PLFilter
    pagination_class = TradeMgtPagination

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset.filter(sales_trn__pfs__reviewed=True, purchase_trn__pfs__reviewed=True).distinct()

class PLView(APIView):
    def get(self, request, *args, **kwargs):
        trade_id = kwargs.get('pk')  # URL parameter for trade ID
        
        if trade_id:  # If `pk` is provided, retrieve a specific trade
            try:
                trade = SalesPurchase.objects.filter(pfs__reviewed=True).distinct().get(id=trade_id)
            except SalesPurchase.DoesNotExist:
                return Response({'detail': 'Trade not found.'}, status=status.HTTP_404_NOT_FOUND)

            trade_serializer = PLSerializer(trade)
            response_data = trade_serializer.data
            return Response(response_data)
        else:  # If `pk` is not provided, list all trades
            trades = get_authorized_queryset(request, SalesPurchase.objects.filter(pfs__reviewed=True).distinct())
            if 'page' in request.query_params:
                paginator = TradeMgtPagination()
                page = paginator.paginate_queryset(trades, request)
                serializer = PLSerializer(page, many=True)
                return paginator.get_paginated_response(serializer.data)
            
            serializer = PLSerializer(trades, many=True)
            return Response(serializer.data)
        

class PendingBalanceView(APIView):
    def get(self, request, *args, **kwargs):
        trn = request.query_params.get('trn')
        product_code = request.query_params.get('product_code')
        product_name = request.query_params.get('product_name')
        # hs_code = request.query_params.get('hs_code')
        purchase_bl_number = request.query_params.get('purchase_bl_number')
        
        try:
            trade = Trade.objects.get(id=trn)
            
            if not trade:
                return Response({'error': 'Trade not found'}, status=404)
            
            clean_code = (product_code or '').replace('\xa0', ' ').strip()

            def find_pending_product(trade_obj, p_code, p_name):
                # 1. Exact match with cleaned code
                prod = TradePending.objects.filter(
                    trn=trade_obj,
                    product_code=p_code,
                    product_name=p_name,
                    trade_type=trade_obj.trade_type
                ).first()
                if not prod and p_code:
                    # 2. Check candidates for this trade & product_name with whitespace / \xa0 normalization
                    candidates = TradePending.objects.filter(
                        trn=trade_obj,
                        product_name=p_name,
                        trade_type=trade_obj.trade_type
                    )
                    for cand in candidates:
                        cand_code_clean = (cand.product_code or '').replace('\xa0', ' ').strip()
                        if cand_code_clean.lower() == p_code.lower():
                            return cand
                return prod

            if trade.trade_type == 'Purchase':
                product = find_pending_product(trade, clean_code, product_name)
               
                if product:
                    # Serialize and return the product data
                    serialized_product = TradePendingSerializer(product)
                    return Response({'pending_balance': serialized_product.data})
                else:
                    return Response({'pending_balance': 0})
            
            else:  # Sales trade type
                product = find_pending_product(trade, clean_code, product_name)
               
                if product:
                    sp_product = SalesPurchaseProduct.objects.filter(
                        sp__bl_number=purchase_bl_number,
                        sp__trn__trade_type='Purchase',
                        product_name=product_name
                    ).first()
                   
                    # Serialize and return the product data
                    serialized_product = SalesPendingSerializer(product)
                    sp_serialized = SalesPurchaseProductSerializer(sp_product)
                    return Response({'pending_balance': serialized_product.data, 'sp_product': sp_serialized.data})
                else:
                    return Response({'pending_balance': 0})

        except Trade.DoesNotExist:
            return Response({'error': 'Trade not found'}, status=404)

class AdvanceAmountView(APIView):
    def get(self, request, *args, **kwargs):
        sp_id = request.query_params.get('sp')
        
        try:
            # Get the SalesPurchase instance
            sp = SalesPurchase.objects.get(id=sp_id)
            # Get the PrePayment instance using the Trade from SalesPurchase
            prepayment = PrePayment.objects.filter(trn=sp.trn).first()
            
            if prepayment:
                return Response({'advance_amount': prepayment.advance_amount})
            else:
                return Response({'advance_amount': 0})

        except SalesPurchase.DoesNotExist:
            return Response({'error': 'Sales/Purchase record not found'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


class TradeReportView(APIView):
    def get(self, request, *args, **kwargs):
        trn = request.query_params.get('trn')
        
        try:
            # Get the SalesPurchase instance
            trade = Trade.objects.get(id=trn)
            
            trade_serializer = TradeReportSerializer(trade)
            response_data = trade_serializer.data
            return Response(response_data)
        except Trade.DoesNotExist:
            return Response({'error': 'Trade record not found'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


class InventoryDetailView(APIView):
    def get(self, request, *args, **kwargs):
        id = request.query_params.get('id')

        # Validate if `id` is provided
        if not id:
            return Response({'error': 'Inventory ID is required'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            # Get the Inventory instance
            inventory = Inventory.objects.get(id=id)

            # Filter SalesPurchaseProduct records based on Inventory details
            sps = SalesPurchaseProduct.objects.filter(
                product_name=inventory.product_name,
                batch_number=inventory.batch_number,
                production_date=inventory.production_date,
                sp__reviewed=True
            )

            # Serialize the filtered SalesPurchaseProduct records
            sp_serializer = InventoryDetailProductSerializer(sps, many=True)

            # Return serialized data
            return Response(sp_serializer.data, status=status.HTTP_200_OK)
        
        except Inventory.DoesNotExist:
            return Response({'error': 'Inventory record not found'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            return Response({'error': f'An error occurred: {str(e)}'}, status=status.HTTP_400_BAD_REQUEST)
