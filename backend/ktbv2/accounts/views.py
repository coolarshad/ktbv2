from django.shortcuts import render
from rest_framework.response import Response
from rest_framework.views import APIView
from trademgt.models import Trade, PreSalePurchase, SalesPurchase, PaymentFinance, PrePayment, Inventory
from trademgt.serializers import InventorySerializer
from costmgt.models import FinalProduct, Additive, RawMaterial, ConsumptionFormula, Packing, Category
from notifications.models import Notification
# Create your views here.
from rest_framework import generics, status, filters
from rest_framework.pagination import PageNumberPagination
from django_filters.rest_framework import DjangoFilterBackend
from accounts.models import CustomUser, Organization, Permission, ActivityLog
from .serializers import (
    OrganizationSerializer, PermissionSerializer, UserSerializer,
    UserProfileSerializer, ChangePasswordSerializer, ActivityLogSerializer,
    UserRecipientSerializer
)
from rest_framework.permissions import BasePermission, IsAuthenticated

class OrganizationListCreateView(generics.ListCreateAPIView):
    queryset = Organization.objects.all()
    serializer_class = OrganizationSerializer

class OrganizationRetrieveUpdateDestroyView(generics.RetrieveUpdateDestroyAPIView):
    queryset = Organization.objects.all()
    serializer_class = OrganizationSerializer

class HasPermission(BasePermission):
    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if request.user.is_superuser:
            return True

        required_permission = getattr(view, 'required_permission', None)
        if not required_permission:
            return True

        return request.user.permissions.filter(code=required_permission).exists()

class UserCRUDPermission(BasePermission):
    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if request.user.is_superuser:
            return True

        user_perms = set(request.user.permissions.values_list('code', flat=True))

        if request.method in ('GET', 'HEAD', 'OPTIONS'):
            return 'view_users' in user_perms
        elif request.method == 'POST':
            return 'create_users' in user_perms
        elif request.method in ('PUT', 'PATCH'):
            return 'update_users' in user_perms
        elif request.method == 'DELETE':
            return 'delete_users' in user_perms

        return False

class UserListCreateView(generics.ListCreateAPIView):
    queryset = CustomUser.objects.all().order_by('-id')
    serializer_class = UserSerializer
    permission_classes = [IsAuthenticated, UserCRUDPermission]

class UserRetrieveUpdateDestroyView(generics.RetrieveUpdateDestroyAPIView):
    queryset = CustomUser.objects.all().order_by('-id')
    serializer_class = UserSerializer
    permission_classes = [IsAuthenticated, UserCRUDPermission]

class NotifyRecipientListView(generics.ListAPIView):
    """
    Returns active users for notification/email multiselect dropdowns.
    - Superusers, Manager2, or users with 'view_users' permission see all active users.
    - Regular users see active members of any organization they belong to, plus themselves.
    - Users with no organization see themselves.
    """
    permission_classes = [IsAuthenticated]
    serializer_class = UserRecipientSerializer

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return CustomUser.objects.none()

        if user.is_superuser or user.role == 'Manager2' or user.permissions.filter(code='view_users').exists():
            return CustomUser.objects.filter(is_active=True).order_by('name')

        org_ids = list(user.organizations.values_list('id', flat=True))
        if org_ids:
            return CustomUser.objects.filter(
                is_active=True,
                organizations__in=org_ids
            ).distinct().order_by('name')

        return CustomUser.objects.filter(id=user.id, is_active=True)


# List + Create
class PermissionListCreateView(generics.ListCreateAPIView):
    queryset = Permission.objects.all()
    serializer_class = PermissionSerializer

    def create(self, request, *args, **kwargs):
        # Check if request.data is a list
        is_many = isinstance(request.data, list)
        serializer = self.get_serializer(data=request.data, many=is_many)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        headers = self.get_success_headers(serializer.data)
        return Response(serializer.data, status=status.HTTP_201_CREATED, headers=headers)

# Retrieve + Update + Delete
class PermissionRetrieveUpdateDestroyView(generics.RetrieveUpdateDestroyAPIView):
    queryset = Permission.objects.all()
    serializer_class = PermissionSerializer

class DashboardAPIView(APIView):
    def get(self, request):
        from django.db.models import Q, Sum
        from accounts.mixins import get_authorized_queryset

        # Scoped querysets for authorized access
        auth_trades = get_authorized_queryset(request, Trade.objects.all())
        auth_presales = get_authorized_queryset(request, PreSalePurchase.objects.all())
        auth_sps = get_authorized_queryset(request, SalesPurchase.objects.all())
        auth_pfs = get_authorized_queryset(request, PaymentFinance.objects.all())
        auth_prepayments = get_authorized_queryset(request, PrePayment.objects.all())

        # Trade Management Metrics
        total_trades = auth_trades.count()
        trades_appr = auth_trades.filter(approved=True).count()
        trades_unappr = auth_trades.filter(approved=False).count()

        # Pending: Approved trades which do not yet have any sales/purchase entry
        trades_pending = auth_trades.filter(approved=True).exclude(
            id__in=SalesPurchase.objects.values_list('trn_id', flat=True)
        ).count()

        total_presales = auth_presales.count()
        presales_appr = auth_presales.filter(approved=True).count()

        total_sales_purchases = auth_sps.count()
        sales_purchases_appr = auth_sps.filter(reviewed=True).count()

        total_payment_finance = auth_pfs.count()
        payment_finance_appr = auth_pfs.filter(reviewed=True).count()

        total_pre_payment = auth_prepayments.count()
        pre_payment_appr = auth_prepayments.filter(reviewed=True).count()

        # Financial & Compliance Summary Metrics
        # 1. Insurance Pending Count (trades where policy number is blank, null, NA, N/A, PENDING, or NONE)
        insurance_pending_query = (
            Q(insurance_policy_number__isnull=True) |
            Q(insurance_policy_number__exact='') |
            Q(insurance_policy_number__iexact='na') |
            Q(insurance_policy_number__iexact='n/a') |
            Q(insurance_policy_number__iexact='n.a.') |
            Q(insurance_policy_number__iexact='pending') |
            Q(insurance_policy_number__iexact='none')
        )
        insurance_pending_count = auth_trades.filter(insurance_pending_query).count()

        # Cancelled trades ('Sales Cancel' / 'Purchase Cancel' categories)
        cancelled_trades_count = auth_trades.filter(trade_category__icontains='cancel').count()

        # 2. Account Receivables (Sales Trades) - Optimized with single query annotation
        from django.db.models import Value, FloatField
        from django.db.models.functions import Coalesce

        sales_sps = auth_sps.filter(trn__trade_type='Sales').annotate(
            total_received=Coalesce(Sum('pfs__balance_payment_received'), Value(0.0), output_field=FloatField()) +
                           Coalesce(Sum('pfs__advance_adjusted'), Value(0.0), output_field=FloatField())
        ).values('invoice_amount', 'total_received')

        total_ar = 0.0
        for sp in sales_sps:
            invoiced_amt = sp['invoice_amount'] or 0.0
            total_received = sp['total_received'] or 0.0
            balance_due = max(0.0, round(invoiced_amt - total_received, 2))
            total_ar += balance_due
        account_receivables = round(total_ar, 2)

        # 3. Account Payables (Purchase Trades) - Optimized with single query annotation
        purchase_sps = auth_sps.filter(trn__trade_type='Purchase').annotate(
            total_paid=Coalesce(Sum('pfs__balance_payment_made'), Value(0.0), output_field=FloatField()) +
                       Coalesce(Sum('pfs__advance_adjusted'), Value(0.0), output_field=FloatField())
        ).values('invoice_amount', 'logistic_cost', 'total_paid')

        total_ap = 0.0
        for sp in purchase_sps:
            invoiced_amt = (sp['invoice_amount'] or 0.0) + (sp['logistic_cost'] or 0.0)
            total_paid = sp['total_paid'] or 0.0
            balance_due = max(0.0, round(invoiced_amt - total_paid, 2))
            total_ap += balance_due
        account_payables = round(total_ap, 2)


        # Cost Management Metrics
        total_products = FinalProduct.objects.count()
        products_appr = FinalProduct.objects.filter(approved=True).count()

        total_additives = Additive.objects.count()
        additives_appr = Additive.objects.filter(approved=True).count()

        total_raw_materials = RawMaterial.objects.count()
        raw_materials_appr = RawMaterial.objects.filter(approved=True).count()

        total_consumptions = ConsumptionFormula.objects.count()
        consumptions_appr = ConsumptionFormula.objects.filter(approved=True).count()

        total_packings = Packing.objects.count()
        packings_appr = Packing.objects.filter(approved=True).count()
        
        # Unread notifications for current user
        if request.user and request.user.is_authenticated:
            unread_notifications = Notification.objects.filter(recipient=request.user, is_read=False).count()
            recent_notifications = Notification.objects.filter(recipient=request.user).order_by('-created_at')[:5].values('id', 'verb', 'message', 'created_at', 'is_read')
        else:
            unread_notifications = 0
            recent_notifications = []

        # Recent Trade Activities
        recent_trades = auth_trades.order_by('-id')[:5].values('id', 'trn', 'trd', 'trade_type', 'company', 'approved')
        recent_presales = auth_presales.order_by('-id')[:5].values('id', 'date', 'trn__trn', 'approved')

        # Inventory Stock Summary Aggregated by Product Name
        from trademgt.models import ProductName
        inventory_summary = (
            Inventory.objects.values('product_name', 'unit')
            .annotate(total_stock=Sum('quantity'))
            .order_by('-total_stock')
        )
        product_name_map = {str(pn.id): pn.name for pn in ProductName.objects.all()}
        recent_inventory_data = []
        for item in inventory_summary:
            pn_id = str(item['product_name'])
            recent_inventory_data.append({
                'product_name': product_name_map.get(pn_id, pn_id),
                'total_stock': round(item['total_stock'] or 0, 2),
                'unit': item['unit'] or ''
            })

        # Recent Cost Activities
        recent_cost_activities = FinalProduct.objects.order_by('-id')[:5].values('id', 'date', 'total_qty', 'total_cfr_pricing', 'approved')
        recent_consumptions = ConsumptionFormula.objects.order_by('-id')[:5].values('id', 'ref', 'date', 'approved')
        
        return Response({
            'trade_management': {
                'metrics': {
                    'pending': trades_pending,
                    'approved': trades_appr,
                    'unapproved': trades_unappr,
                    'trades': {'total': total_trades, 'approved': trades_appr, 'pending': trades_unappr},
                    'presales': {'total': total_presales, 'approved': presales_appr, 'pending': total_presales - presales_appr},
                    'sales_purchases': {'total': total_sales_purchases, 'approved': sales_purchases_appr, 'pending': total_sales_purchases - sales_purchases_appr},
                    'payment_finance': {'total': total_payment_finance, 'approved': payment_finance_appr, 'pending': total_payment_finance - payment_finance_appr},
                    'pre_payment': {'total': total_pre_payment, 'approved': pre_payment_appr, 'pending': total_pre_payment - pre_payment_appr},
                },
                'financial_summary': {
                    'account_receivables': account_receivables,
                    'account_payables': account_payables,
                    'insurance_pending': insurance_pending_count,
                    'cancelled_trades': cancelled_trades_count,
                },
                'recent_trades': list(recent_trades),
                'recent_presales': list(recent_presales),
                'recent_inventory': recent_inventory_data,
            },
            'cost_management': {
                'metrics': {
                    'products': {'total': total_products, 'approved': products_appr, 'pending': total_products - products_appr},
                    'additives': {'total': total_additives, 'approved': additives_appr, 'pending': total_additives - additives_appr},
                    'raw_materials': {'total': total_raw_materials, 'approved': raw_materials_appr, 'pending': total_raw_materials - raw_materials_appr},
                    'consumptions': {'total': total_consumptions, 'approved': consumptions_appr, 'pending': total_consumptions - consumptions_appr},
                    'packings': {'total': total_packings, 'approved': packings_appr, 'pending': total_packings - packings_appr},
                },
                'recent_products': list(recent_cost_activities),
                'recent_consumptions': list(recent_consumptions),
            },
            'general': {
                'unread_notifications': unread_notifications,
                'recent_notifications': list(recent_notifications)
            }
        })

class UserProfileAPIView(generics.RetrieveUpdateAPIView):
    permission_classes = [IsAuthenticated]
    serializer_class = UserProfileSerializer

    def get_object(self):
        return CustomUser.objects.prefetch_related('organizations', 'permissions').get(pk=self.request.user.pk)

class ChangePasswordAPIView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, *args, **kwargs):
        serializer = ChangePasswordSerializer(data=request.data)
        if serializer.is_valid():
            user = request.user
            user.set_password(serializer.validated_data.get("new_password"))
            user.save()
            return Response({"detail": "Password successfully updated."}, status=status.HTTP_200_OK)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

class AdminPasswordResetAPIView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, *args, **kwargs):
        if not request.user.is_superuser and not request.user.permissions.filter(code='update_users').exists():
            return Response({"detail": "You do not have permission to reset user passwords."}, status=status.HTTP_403_FORBIDDEN)

        user_id = kwargs.get('pk')
        try:
            target_user = CustomUser.objects.get(pk=user_id)
        except CustomUser.DoesNotExist:
            return Response({"detail": "User not found."}, status=status.HTTP_404_NOT_FOUND)

        serializer = ChangePasswordSerializer(data=request.data)
        if serializer.is_valid():
            target_user.set_password(serializer.validated_data.get("new_password"))
            target_user.save()
            return Response({"detail": f"Password successfully reset for {target_user.email}."}, status=status.HTTP_200_OK)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

class ActivityLogPagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = 'page_size'
    max_page_size = 100

class ActivityLogListAPIView(generics.ListAPIView):
    queryset = ActivityLog.objects.select_related('actor').all().order_by('-timestamp')
    serializer_class = ActivityLogSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = ActivityLogPagination
    filter_backends = [DjangoFilterBackend, filters.SearchFilter]
    filterset_fields = ['actor', 'action']
    search_fields = ['resource', 'actor__name', 'actor__email', 'action']