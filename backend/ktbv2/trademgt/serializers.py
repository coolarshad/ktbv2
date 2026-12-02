# serializers.py
import re
import math
from rest_framework import serializers
from drf_writable_nested import WritableNestedModelSerializer
from .models import *

class CompanySerializer(serializers.ModelSerializer):
    class Meta:
        model = Company
        fields = '__all__'

class BankSerializer(serializers.ModelSerializer):
    class Meta:
        model = Bank
        fields = '__all__'

class UnitSerializer(serializers.ModelSerializer):
    class Meta:
        model = Unit
        fields = '__all__'

# class KycSerializer(serializers.ModelSerializer):
#     class Meta:
#         model = Kyc
#         fields = '__all__'

class KycBankDetailSerializer(serializers.ModelSerializer):
    class Meta:
        model = KycBankDetail
        fields = ['id', 'banker', 'address', 'swiftCode', 'accountNumber']

class KycDocumentSerializer(serializers.ModelSerializer):
    class Meta:
        model = KycDocument
        fields = ['id', 'kyc', 'name', 'file', 'uploaded_at']

class KycSerializer(serializers.ModelSerializer):
    bank_details = KycBankDetailSerializer(many=True, required=False)
    documents = KycDocumentSerializer(many=True, read_only=True)
    notified_users_emails = serializers.SerializerMethodField()

    class Meta:
        model = Kyc
        fields = '__all__'

    def get_notified_users_emails(self, obj):
        if hasattr(obj, 'notified_users'):
            return list(obj.notified_users.values_list('email', flat=True))
        return []

    def to_internal_value(self, data):
        if hasattr(data, 'getlist'):
            # Convert QueryDict / MultiValueDict to a standard dict so DRF ListSerializer
            # does not treat it as HTML multi-field list (which breaks JSON-stringified nested fields)
            dict_data = {}
            for key in data:
                val = data.getlist(key)
                if len(val) == 1:
                    dict_data[key] = val[0]
                else:
                    dict_data[key] = val
            data = dict_data
        elif hasattr(data, 'copy'):
            data = data.copy()
        else:
            data = dict(data)

        # Empty expiry date from multipart/form-data -> NULL
        if 'expiry_date' in data and (data['expiry_date'] is None or str(data['expiry_date']).strip() in ('', 'null', 'undefined')):
            data['expiry_date'] = None

        raw_bank_details = data.get('bank_details')
        if isinstance(raw_bank_details, str):
            import json
            stripped = raw_bank_details.strip()
            if not stripped or stripped.lower() in ('null', 'none', 'undefined', '""', "''", '[]'):
                data['bank_details'] = []
            else:
                try:
                    parsed = json.loads(stripped)
                    if isinstance(parsed, list):
                        data['bank_details'] = [
                            item for item in parsed
                            if isinstance(item, dict) and any(str(item.get(k) or '').strip() for k in ('banker', 'address', 'swiftCode', 'accountNumber'))
                        ]
                    elif isinstance(parsed, dict):
                        data['bank_details'] = [parsed]
                    else:
                        data['bank_details'] = []
                except Exception:
                    data['bank_details'] = []
        elif raw_bank_details is None:
            data['bank_details'] = []
        elif isinstance(raw_bank_details, list):
            data['bank_details'] = [
                item for item in raw_bank_details
                if isinstance(item, dict) and any(str(item.get(k) or '').strip() for k in ('banker', 'address', 'swiftCode', 'accountNumber'))
            ]

        return super().to_internal_value(data)

    def create(self, validated_data):
        bank_details_data = validated_data.pop('bank_details', [])
        notified_users = validated_data.pop('notified_users', [])
        kyc = Kyc.objects.create(**validated_data)
        if notified_users:
            kyc.notified_users.set(notified_users)
        for bank_detail in bank_details_data:
            KycBankDetail.objects.create(kyc=kyc, **bank_detail)
        return kyc

    def update(self, instance, validated_data):
        has_bank_details = 'bank_details' in validated_data
        bank_details_data = validated_data.pop('bank_details', [])
        notified_users = validated_data.pop('notified_users', None)
        # update KYC fields
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()

        if notified_users is not None:
            instance.notified_users.set(notified_users)

        # Clear and recreate bank details if bank_details was supplied
        if has_bank_details:
            instance.bank_details.all().delete()
            for bank_detail in bank_details_data:
                KycBankDetail.objects.create(kyc=instance, **bank_detail)

        return instance
        
class TradeProductSerializer(serializers.ModelSerializer):
    class Meta:
        model = TradeProduct
        fields = '__all__'
        
    def get_product_details(self, obj):
        if 'product_names' in self.context:
            return self.context['product_names'].get(str(obj.product_name))
        try:
            instance = ProductName.objects.get(id=obj.product_name)
            return ProductNameSerializer(instance).data
        except ProductName.DoesNotExist:
            return None
    def get_supplier_details(self, obj):
        if 'kycs' in self.context:
            return self.context['kycs'].get(str(obj.packaging_supplier))
        try:
            instance = Kyc.objects.get(id=obj.packaging_supplier)  # or use another field to identify the company
            return KycSerializer(instance).data
        except Kyc.DoesNotExist:
            return None
    def get_packing_details(self, obj):
        if 'packings' in self.context:
            return self.context['packings'].get(str(obj.mode_of_packing))
        try:
            instance = Packing.objects.get(id=obj.mode_of_packing)  # or use another field to identify the company
            return PackingSerializer(instance).data
        except Packing.DoesNotExist:
            return None
    
    def get_ref_trn_details(self, obj):
        if not obj.ref_trn or obj.ref_trn == 'NA':
            return None
        if 'trades_by_trn' in self.context:
            trade_obj = self.context['trades_by_trn'].get(obj.ref_trn)
            if trade_obj:
                return trade_obj.trn
        try:
            instance = Trade.objects.get(trn=obj.ref_trn)
            if 'trades_by_trn' not in self.context:
                self.context['trades_by_trn'] = {}
            self.context['trades_by_trn'][obj.ref_trn] = instance
            return instance.trn
        except Trade.DoesNotExist:
            return None
    
    def get_container_details(self, obj):
        if 'shipment_sizes' in self.context:
            return self.context['shipment_sizes'].get(str(obj.container_shipment_size))
        try:
            instance = ShipmentSize.objects.get(id=obj.container_shipment_size)
            return ShipmentSizeSerializer(instance).data
        except ShipmentSize.DoesNotExist:
            return None
    

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
       
        # Add the serialized company details to the response
        ret['productName'] = self.get_product_details(instance)
        ret['supplier'] = self.get_supplier_details(instance)
        ret['packing'] = self.get_packing_details(instance)
        ret['refTrn'] = self.get_ref_trn_details(instance)
        ret['shipmentSize'] = self.get_container_details(instance)

        return ret

class TradeExtraCostSerializer(serializers.ModelSerializer):
    class Meta:
        model = TradeExtraCost
        fields = '__all__'

class TradeSerializer(serializers.ModelSerializer):
    trade_products = serializers.SerializerMethodField()
    trade_extra_costs = TradeExtraCostSerializer(many=True, read_only=True)
    notified_users_emails = serializers.SerializerMethodField()

    
    class Meta:
        model = Trade
        fields = '__all__'

    def validate_trn(self, value):
        if not self.instance:  # Only validate on creation
            if Trade.objects.filter(trn=value).exists():
                raise serializers.ValidationError(f"Trade with TRN '{value}' already exists.")
        return value

    def validate_insurance_policy_number(self, value):
        if not value:
            return 'NA'
        val_str = str(value).strip()
        if val_str.upper() == 'NA':
            return 'NA'
        if len(val_str) <= 8 or not re.match(r'^[a-zA-Z0-9\-_/]+$', val_str):
            raise serializers.ValidationError("Insurance Policy Number must be 'NA' or more than 8 alphanumeric characters.")
        return val_str

    def get_trade_products(self, obj):
        products = obj.trade_products.all()
        request = self.context.get('request')
        if request and request.GET.get('q'):
            q_val = request.GET.get('q').strip()
            if q_val:
                matching_products = []
                for p in products:
                    if p.product_code and q_val.lower() in p.product_code.lower():
                        matching_products.append(p)
                        continue
                    if p.product_name and q_val.lower() in p.product_name.lower():
                        matching_products.append(p)
                        continue
                    if p.product_name_for_client and q_val.lower() in p.product_name_for_client.lower():
                        matching_products.append(p)
                        continue
                    try:
                        from trademgt.models import ProductName
                        p_name_obj = ProductName.objects.get(id=p.product_name)
                        if q_val.lower() in p_name_obj.name.lower():
                            matching_products.append(p)
                            continue
                    except Exception:
                        pass
                    try:
                        if float(q_val) == float(p.rate_in_usd):
                            matching_products.append(p)
                            continue
                    except ValueError:
                        pass
                if matching_products:
                    return TradeProductSerializer(matching_products, many=True, context=self.context).data

        return TradeProductSerializer(products, many=True, context=self.context).data

    def get_notified_users_emails(self, obj):
        if hasattr(obj, 'notified_users'):
            return list(obj.notified_users.values_list('email', flat=True))
        return []

    ## additional related info
    def get_company_details(self, obj):
        if 'companies' in self.context:
            return self.context['companies'].get(str(obj.company))
        try:
            company_instance = Company.objects.get(id=obj.company)  
            return CompanySerializer(company_instance).data
        except Company.DoesNotExist:
            return None 

    def get_kyc_details(self, obj):
        if 'kycs' in self.context:
            return self.context['kycs'].get(str(obj.customer_company_name))
        try:
            kyc_instance = Kyc.objects.get(id=obj.customer_company_name)  # or use another field to identify the company
            return KycSerializer(kyc_instance).data
        except Kyc.DoesNotExist:
            return None
    
    def get_bank_details(self, obj):
        if 'banks' in self.context:
            return self.context['banks'].get(str(obj.bank_name_address))
        try:
            instance = Bank.objects.get(id=obj.bank_name_address)
            return BankSerializer(instance).data
        except Bank.DoesNotExist:
            return None
    def get_currency_details(self, obj):
        if 'currencies' in self.context:
            return self.context['currencies'].get(str(obj.currency_selection))
        try:
            instance = Currency.objects.get(id=obj.currency_selection)
            return CurrencySerializer(instance).data
        except Currency.DoesNotExist:
            return None
    def get_payment_term_details(self, obj):
        if 'payment_terms' in self.context:
            return self.context['payment_terms'].get(str(obj.payment_term))
        try:
            instance = PaymentTerm.objects.get(id=obj.payment_term)
            return PaymentTermSerializer(instance).data
        except PaymentTerm.DoesNotExist:
            return None
    # def get_container_details(self, obj):
    #     try:
    #         instance = ShipmentSize.objects.get(id=obj.container_shipment_size)
    #         return ShipmentSizeSerializer(instance).data
    #     except ShipmentSize.DoesNotExist:
    #         return None

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        ret['companyName'] = self.get_company_details(instance)
        ret['customer'] = self.get_kyc_details(instance)
        ret['bank'] = self.get_bank_details(instance)
        ret['currency'] = self.get_currency_details(instance)
        ret['paymentTerm'] = self.get_payment_term_details(instance)
        # ret['shipmentSize'] = self.get_container_details(instance)
        
        # Detect broken records (NaN or Inf)
        ret['is_broken_record'] = False
        def clean_nans(d):
            if isinstance(d, dict):
                for k, v in list(d.items()):
                    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
                        d[k] = "NaN"
                        ret['is_broken_record'] = True
                    elif isinstance(v, (dict, list)):
                        clean_nans(v)
            elif isinstance(d, list):
                for item in d:
                    clean_nans(item)
        
        clean_nans(ret)
        
        return ret


class PrintSerializer(serializers.ModelSerializer):
    trade_products = TradeProductSerializer(many=True, read_only=True)
    trade_extra_costs = TradeExtraCostSerializer(many=True, read_only=True)
    # related_trades = serializers.PrimaryKeyRelatedField(
    #     queryset=Trade.objects.all(),
    #     many=True,
    #     required=False,
        
    # )
    
    class Meta:
        model = Trade
        fields = '__all__'    
    
    def get_currency_details(self, obj):
        try:
            instance = Currency.objects.get(id=obj.currency_selection)
            return CurrencySerializer(instance).data
        except Currency.DoesNotExist:
            return None

    def get_payment_term_details(self, obj):
        try:
            instance = PaymentTerm.objects.get(id=obj.payment_term)
            return PaymentTermSerializer(instance).data
        except PaymentTerm.DoesNotExist:
            return None

    def get_company_details(self, obj):
        # Fetch company details manually
        try:
            # Assuming `company` field in `Trade` contains company name or ID
            company_instance = Company.objects.get(id=obj.company)  # or use another field to identify the company
            return CompanySerializer(company_instance).data
        except Company.DoesNotExist:
            return None  # Or handle it as needed

    def get_kyc_details(self, obj):
        # Fetch company details manually
        try:
            # Assuming `company` field in `Trade` contains company name or ID
            kyc_instance = Kyc.objects.get(id=obj.customer_company_name)  # or use another field to identify the company
            return KycSerializer(kyc_instance).data
        except Kyc.DoesNotExist:
            return None  # Or handle it as needed
    
    def get_bank_details(self, obj):
        # Fetch company details manually
        try:
            # Assuming `company` field in `Trade` contains company name or ID
            instance = Bank.objects.get(id=obj.bank_name_address)  # or use another field to identify the company
            return BankSerializer(instance).data
        except Bank.DoesNotExist:
            return None  # Or handle it as needed
    
    # def get_container_details(self, obj):
    #     try:
    #         instance = ShipmentSize.objects.get(id=obj.container_shipment_size)
    #         return ShipmentSizeSerializer(instance).data
    #     except ShipmentSize.DoesNotExist:
    #         return None


    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        ret['company'] = self.get_company_details(instance)
        ret['customer_company_name'] = self.get_kyc_details(instance)
        ret['bank_name_address'] = self.get_bank_details(instance)
        ret['paymentTerm'] = self.get_payment_term_details(instance)
        # ret['shipmentSize'] = self.get_container_details(instance)
        ret['currency'] = self.get_currency_details(instance)
        
        return ret

    


class PaymentTermSerializer(serializers.ModelSerializer):
    class Meta:
        model = PaymentTerm
        fields = '__all__'

class PreDocumentSerializer(serializers.ModelSerializer):
    class Meta:
        model = PreDocument
        fields = '__all__'
    
    def get_doc_details(self, obj):
        try:
            instance = DocumentsRequired.objects.get(id=obj.name)
            return DocumentsRequiredSerializer(instance).data
        except DocumentsRequired.DoesNotExist:
            return None
    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
     
        ret['doc'] = self.get_doc_details(instance)
        
        return ret
    
class PreSalePurchaseSerializer(serializers.ModelSerializer):
    documentRequired = PreDocumentSerializer(many=True, read_only=True)
    notified_users_emails = serializers.SerializerMethodField()

    class Meta:
        model = PreSalePurchase
        fields = '__all__'

    def get_notified_users_emails(self, obj):
        if hasattr(obj, 'notified_users'):
            return list(obj.notified_users.values_list('email', flat=True))
        return []

    def get_trade_details(self, obj):
        if obj.trn:
            return TradeSerializer(obj.trn, context=self.context).data
        return None
    def get_doc_details(self, obj):
        try:
            if hasattr(obj, 'predocument_set'):
                return PreDocumentSerializer(obj.predocument_set.all(), many=True, context=self.context).data
            instance = PreDocument.objects.filter(presalepurchase=obj)
            return PreDocumentSerializer(instance, many=True, context=self.context).data
        except Exception:
            return None
    def get_pi_details(self, obj):
        try:
            if hasattr(obj, 'acknowledgedpi_set'):
                return AcknowledgedPISerializer(obj.acknowledgedpi_set.all(), many=True, context=self.context).data
            instance = AcknowledgedPI.objects.filter(presalepurchase=obj)
            return AcknowledgedPISerializer(instance, many=True, context=self.context).data
        except Exception:
            return None
    def get_po_details(self, obj):
        try:
            if hasattr(obj, 'acknowledgedpo_set'):
                return AcknowledgedPOSerializer(obj.acknowledgedpo_set.all(), many=True, context=self.context).data
            instance = AcknowledgedPO.objects.filter(presalepurchase=obj)
            return AcknowledgedPOSerializer(instance, many=True, context=self.context).data
        except Exception:
            return None
    
    def to_representation(self, instance):
        ret = super().to_representation(instance)
        ret['trade'] = self.get_trade_details(instance)
        ret['documentRequired'] = self.get_doc_details(instance)
        ret['acknowledgedPI'] = self.get_pi_details(instance)
        ret['acknowledgedPO'] = self.get_po_details(instance)
        return ret



class AcknowledgedPISerializer(serializers.ModelSerializer):
    class Meta:
        model = AcknowledgedPI
        fields = '__all__'


class AcknowledgedPOSerializer(serializers.ModelSerializer):
    class Meta:
        model = AcknowledgedPO
        fields = '__all__'

class DocumentsRequiredSerializer(serializers.ModelSerializer):
    class Meta:
        model = DocumentsRequired
        fields = '__all__'

class PrePaymentSerializer(serializers.ModelSerializer):
    notified_users_emails = serializers.SerializerMethodField()

    class Meta:
        model = PrePayment
        fields = '__all__'

    def get_notified_users_emails(self, obj):
        if hasattr(obj, 'notified_users'):
            return list(obj.notified_users.values_list('email', flat=True))
        return []
    
    def get_trade_details(self, obj):
        if obj.trn:
            return TradeSerializer(obj.trn, context=self.context).data
        return None

    def get_payment_term_details(self, obj):
        term_id = str(obj.trn.payment_term) if obj.trn else None
        if term_id:
            if 'payment_terms' in self.context:
                return self.context['payment_terms'].get(term_id)
            try:
                instance = PaymentTerm.objects.get(id=term_id)
                return PaymentTermSerializer(instance).data
            except PaymentTerm.DoesNotExist:
                pass
        return None

    def get_kyc_details(self, obj):
        kyc_id = str(obj.trn.customer_company_name) if obj.trn else None
        if kyc_id:
            if 'kycs' in self.context:
                return self.context['kycs'].get(kyc_id)
            try:
                kyc_instance = Kyc.objects.get(id=kyc_id)
                return KycSerializer(kyc_instance).data
            except Kyc.DoesNotExist:
                pass
        return None

    def get_presp_details(self, obj):
        if not obj.trn:
            return None
        if 'presps_by_trn_id' in self.context:
            presp_data = self.context['presps_by_trn_id'].get(obj.trn.id)
            if presp_data:
                return presp_data
        try:
            instance = PreSalePurchase.objects.get(trn=obj.trn)
            data = PreSalePurchaseSerializer(instance, context=self.context).data
            if 'presps_by_trn_id' not in self.context:
                self.context['presps_by_trn_id'] = {}
            self.context['presps_by_trn_id'][obj.trn.id] = data
            return data
        except PreSalePurchase.DoesNotExist:
            return None
    
    def get_lcCopy_details(self, obj):
        try:
            if hasattr(obj, 'lccopy_set'):
                return LcCopySerializer(obj.lccopy_set.all(), many=True, context=self.context).data
            instance = LcCopy.objects.filter(prepayment=obj)
            return LcCopySerializer(instance, many=True, context=self.context).data
        except Exception:
            return None
    
    def get_advanceTTCopy_details(self, obj):
        try:
            if hasattr(obj, 'advancettcopy_set'):
                return AdvanceTTCopySerializer(obj.advancettcopy_set.all(), many=True, context=self.context).data
            instance = AdvanceTTCopy.objects.filter(prepayment=obj)
            return AdvanceTTCopySerializer(instance, many=True, context=self.context).data
        except Exception:
            return None
    
    def get_LcAmmendment_details(self, obj):
        try:
            if hasattr(obj, 'lcammendment_set'):
                return LcAmmendmentSerializer(obj.lcammendment_set.all(), many=True, context=self.context).data
            instance = LcAmmendment.objects.filter(prepayment=obj)
            return LcAmmendmentSerializer(instance, many=True, context=self.context).data
        except Exception:
            return None

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        ret['trn'] = self.get_trade_details(instance)
        ret['kyc'] = self.get_kyc_details(instance)
        ret['presp'] = self.get_presp_details(instance)
        ret['payment_term'] = self.get_payment_term_details(instance)
        ret['lcCopy'] = self.get_lcCopy_details(instance)
        ret['advanceTTCopy'] = self.get_advanceTTCopy_details(instance)
        ret['lcAmmendment'] = self.get_LcAmmendment_details(instance)
        
        return ret

class PrePaySerializer(serializers.ModelSerializer):
    class Meta:
        model = Trade
        fields = '__all__'    

    def get_payment_term_details(self, obj):
        # Fetch company details manually
        try:
            # Assuming `company` field in `Trade` contains company name or ID
            instance = PaymentTerm.objects.get(name=obj.payment_term)  # or use another field to identify the company
            return PaymentTermSerializer(instance).data
        except PaymentTerm.DoesNotExist:
            return None  # Or handle it as needed

    def get_kyc_details(self, obj):
        # Fetch company details manually
        try:
            # Assuming `company` field in `Trade` contains company name or ID
            kyc_instance = Kyc.objects.get(id=obj.customer_company_name)  # or use another field to identify the company
            return KycSerializer(kyc_instance).data
        except Kyc.DoesNotExist:
            return None  # Or handle it as needed

    def get_presp_details(self, obj):
        # Fetch company details manually
        try:
            # Assuming `company` field in `Trade` contains company name or ID
            instance = PreSalePurchase.objects.get(trn=obj.id)  # or use another field to identify the company
            return PreSalePurchaseSerializer(instance).data
        except PreSalePurchase.DoesNotExist:
            return None  # Or handle it as needed

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        ret['kyc'] = self.get_kyc_details(instance)
        ret['presp'] = self.get_presp_details(instance)
        ret['payment_term'] = self.get_payment_term_details(instance)
        
        return ret

class LcCopySerializer(serializers.ModelSerializer):
    class Meta:
        model = LcCopy
        fields = '__all__'

class LcAmmendmentSerializer(serializers.ModelSerializer):
    class Meta:
        model = LcAmmendment
        fields = '__all__'

class AdvanceTTCopySerializer(serializers.ModelSerializer):
    class Meta:
        model = AdvanceTTCopy
        fields = '__all__'


class SalesPurchaseProductSerializer(serializers.ModelSerializer):
    class Meta:
        model = SalesPurchaseProduct
        # fields = '__all__'
        exclude = ['pending_qty']
    
    def get_combined_pending_qty(self, obj):
        trade_type = obj.sp.trn.trade_type
        try:
            pending_obj = TradePending.objects.filter(
                product_code=obj.product_code,
                trn=obj.sp.trn,
                trade_type=trade_type
            ).first()
            if pending_obj:
                return pending_obj.balance_qty + obj.bl_qty
            return obj.pending_qty
        except Exception:
            return obj.pending_qty 

    def get_product_details(self, obj):
        if 'product_names' in self.context:
            return self.context['product_names'].get(str(obj.product_name))
        try:
            instance = ProductName.objects.get(id=obj.product_name)
            return ProductNameSerializer(instance).data
        except ProductName.DoesNotExist:
            return None
        
    def to_representation(self, instance):
        ret = super().to_representation(instance)
        ret['productName'] = self.get_product_details(instance)
        ret['pending_qty'] = self.get_combined_pending_qty(instance)
        return ret

class SalesPurchaseExtraChargeSerializer(serializers.ModelSerializer):
    class Meta:
        model = SalesPurchaseExtraCharge
        fields = '__all__'

class PackingListSerializer(serializers.ModelSerializer):
    class Meta:
        model = PackingList
        fields = '__all__'

class BL_CopySerializer(serializers.ModelSerializer):
    class Meta:
        model = BL_Copy
        fields = '__all__'

class InvoiceSerializer(serializers.ModelSerializer):
    class Meta:
        model = Invoice
        fields = '__all__'

class COASerializer(serializers.ModelSerializer):
    class Meta:
        model = COA
        fields = '__all__'

class SalesPurchaseSerializer(serializers.ModelSerializer):
    sp_product = SalesPurchaseProductSerializer(many=True, read_only=True)
    sp_extra_charges = SalesPurchaseExtraChargeSerializer(many=True, read_only=True)
    notified_users_emails = serializers.SerializerMethodField()

    class Meta:
        model = SalesPurchase
        fields = '__all__'

    def get_notified_users_emails(self, obj):
        if hasattr(obj, 'notified_users'):
            return list(obj.notified_users.values_list('email', flat=True))
        return []
    
    def get_trade_details(self, obj):
        if obj.trn:
            return TradeSerializer(obj.trn, context=self.context).data
        return None

    def get_prepay_details(self, obj):
        if not obj.trn:
            return None
        if 'prepayments_by_trn_id' in self.context:
            prepay_data = self.context['prepayments_by_trn_id'].get(obj.trn.id)
            if prepay_data:
                return prepay_data
        try:
            instance = PrePayment.objects.get(trn=obj.trn)
            data = PrePaymentSerializer(instance, context=self.context).data
            if 'prepayments_by_trn_id' not in self.context:
                self.context['prepayments_by_trn_id'] = {}
            self.context['prepayments_by_trn_id'][obj.trn.id] = data
            return data
        except PrePayment.DoesNotExist:
            return None
    
    def get_packingList_details(self, obj):
        try:
            if hasattr(obj, 'packinglist_set'):
                return PackingListSerializer(obj.packinglist_set.all(), many=True, context=self.context).data
            instance = PackingList.objects.filter(sp=obj)
            return PackingListSerializer(instance, many=True, context=self.context).data
        except Exception:
            return None
        

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        ret['trn'] = self.get_trade_details(instance)
        ret['prepayment'] = self.get_prepay_details(instance)
        ret['packingList'] = self.get_packingList_details(instance)
        return ret
        


class SPSerializer(serializers.ModelSerializer):
    trade_products = TradeProductSerializer(many=True, read_only=True)
    trade_extra_costs = TradeExtraCostSerializer(many=True, read_only=True)
    
    class Meta:
        model = Trade
        fields = '__all__'    

    def get_prepay_details(self, obj):
        # Fetch company details manually
        try:
            # Assuming `company` field in `Trade` contains company name or ID
            instance = PrePayment.objects.get(trn=obj.id)  # or use another field to identify the company
            return PrePaymentSerializer(instance).data
        except PrePayment.DoesNotExist:
            return None  # Or handle it as needed

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        ret['prepayment'] = self.get_prepay_details(instance)
        return ret

class PFChargesSerializer(serializers.ModelSerializer):
    class Meta:
        model = PFCharges
        fields = '__all__'

class TTCopySerializer(serializers.ModelSerializer):
    class Meta:
        model = TTCopy
        fields = '__all__'

class PaymentFinanceSerializer(serializers.ModelSerializer):
    pf_charges = PFChargesSerializer(many=True, read_only=True)
    pf_ttcopy = TTCopySerializer(many=True, read_only=True)
    notified_users_emails = serializers.SerializerMethodField()

    class Meta:
        model = PaymentFinance
        fields = '__all__'

    def get_notified_users_emails(self, obj):
        if hasattr(obj, 'notified_users'):
            return list(obj.notified_users.values_list('email', flat=True))
        return []
    
    def get_sp_details(self, obj):
        try:
            instance = getattr(obj, 'sp', None)
            if not instance and hasattr(obj, 'sp_id') and obj.sp_id:
                instance = SalesPurchase.objects.get(id=obj.sp_id)
            if instance:
                return SalesPurchaseSerializer(instance, context=self.context).data
            return None
        except Exception:
            return None

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        ret['sp'] = self.get_sp_details(instance)
        
        return ret



class PFSerializer(serializers.ModelSerializer):
    class Meta:
        model = Trade
        fields = '__all__'    

    def get_sp_details(self, obj):
        try:
            instance = getattr(obj, 'salespurchase', None)
            if not instance:
                instance = SalesPurchase.objects.get(trn=obj.id)
            return SalesPurchaseSerializer(instance, context=self.context).data
        except SalesPurchase.DoesNotExist:
            return None

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        ret['sp'] = self.get_sp_details(instance)
        return ret



class TradeProductTraceSerializer(serializers.ModelSerializer):
    class Meta:
        model = TradeProductTrace
        fields = '__all__'

class TradeProductRefSerializer(serializers.ModelSerializer):
    class Meta:
        model = TradeProductRef
        fields = '__all__'
    
class SalesProductTraceSerializer(serializers.ModelSerializer):
    class Meta:
        model = TradeProductTrace
        fields = '__all__'

class TradePendingSerializer(serializers.ModelSerializer):
    class Meta:
        model = TradePending
        fields = '__all__'
    
    def get_trade_details(self, obj):
        try:
            instance = Trade.objects.get(trn=obj.trn)
            return TradeSerializer(instance).data
        except Trade.DoesNotExist:
            return None
    def get_product_details(self, obj):
        try:
            instance = ProductName.objects.get(id=obj.product_name)
            return ProductNameSerializer(instance).data
        except ProductName.DoesNotExist:
            return None

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        ret['trade'] = self.get_trade_details(instance)
        ret['productName'] = self.get_product_details(instance)
    
        return ret

class SalesPendingSerializer(serializers.ModelSerializer):
    class Meta:
        model = TradePending
        fields = '__all__'

    def get_trade_details(self, obj):
        try:
            instance = Trade.objects.get(trn=obj.trn)
            return TradeSerializer(instance).data
        except Trade.DoesNotExist:
            return None
    def get_product_details(self, obj):
        try:
            instance = ProductName.objects.get(id=obj.product_name)
            return ProductNameSerializer(instance).data
        except ProductName.DoesNotExist:
            return None

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        ret['trade'] = self.get_trade_details(instance)
        ret['productName'] = self.get_product_details(instance)
    
        return ret

class InventorySerializer(serializers.ModelSerializer):
    class Meta:
        model = Inventory
        fields = '__all__'
    
    def get_product_details(self, obj):
        try:
            instance = ProductName.objects.get(id=obj.product_name)
            return ProductNameSerializer(instance).data
        except ProductName.DoesNotExist:
            return None
    
    def to_representation(self, instance):
        ret = super().to_representation(instance)
       
        ret['productName'] = self.get_product_details(instance)
        return ret

class PackingSerializer(serializers.ModelSerializer):
    class Meta:
        model = Packing
        fields = '__all__'

class ShipmentSizeSerializer(serializers.ModelSerializer):
    class Meta:
        model = ShipmentSize
        fields = '__all__'

class CurrencySerializer(serializers.ModelSerializer):
    class Meta:
        model = Currency
        fields = '__all__'

class ProductNameSerializer(serializers.ModelSerializer):
    class Meta:
        model = ProductName
        fields = '__all__'


class ProfitLossSerializer(serializers.ModelSerializer):
    class Meta:
        model = PL
        fields = '__all__'

    def get_sales_trn_details(self, obj):
        try:
            instance = PaymentFinance.objects.filter(sp=obj.sales_trn).first()
            if instance:
                return PaymentFinanceSerializer(instance, context=self.context).data
            return None
        except Exception:
            return None
    
    def get_purchase_trn_details(self, obj):
        try:
            instance = PaymentFinance.objects.filter(sp=obj.purchase_trn).first()
            if instance:
                return PaymentFinanceSerializer(instance, context=self.context).data
            return None
        except Exception:
            return None

    def to_representation(self, instance):
        ret = super().to_representation(instance)
        ret['salesPF'] = self.get_sales_trn_details(instance)
        ret['purchasePF'] = self.get_purchase_trn_details(instance)
        return ret


class PLSerializer(serializers.ModelSerializer):
    sp_product = SalesPurchaseProductSerializer(many=True, read_only=True)
    sp_extra_charges = SalesPurchaseExtraChargeSerializer(many=True, read_only=True)
    class Meta:
        model = SalesPurchase
        fields = '__all__'
    

    def get_prepay_details(self, obj):
        try:
            instance = PrePayment.objects.filter(trn=obj.trn).first()
            if instance:
                return PrePaymentSerializer(instance).data
            return None
        except Exception:
            return None

    def get_pf_details(self, obj):
        try:
            instance = PaymentFinance.objects.filter(sp=obj.id).first()
            if instance:
                return PaymentFinanceSerializer(instance).data
            return None
        except Exception:
            return None

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        # ret['trn'] = self.get_trade_details(instance)
        ret['prepay'] = self.get_prepay_details(instance)
        ret['pf'] = self.get_pf_details(instance)
        return ret
    

# class TradeReportSerializer(serializers.ModelSerializer):
#     class Meta:
#         model = Trade
#         fields = '__all__'
    
#     def get_sp_details(self, obj):
#         # Fetch company details manually
#         try:
#             # Assuming `company` field in `Trade` contains company name or ID
#             instance = SalesPurchase.objects.get(trn=obj.id)  # or use another field to identify the company
#             return SalesPurchaseSerializer(instance).data
#         except SalesPurchase.DoesNotExist:
#             return None  # Or handle it as needed
    
#     def to_representation(self, instance):
#         ret = super().to_representation(instance)
#         ret['sp'] = self.get_sp_details(instance)
#         return ret


class TradeReportSPSerializer(serializers.ModelSerializer):
    sp_product = SalesPurchaseProductSerializer(many=True, read_only=True)
    sp_extra_charges = SalesPurchaseExtraChargeSerializer(many=True, read_only=True)
    pf = PaymentFinanceSerializer(many=True, source='pfs', read_only=True)

    class Meta:
        model = SalesPurchase
        fields = '__all__'

    def get_trade_details(self, obj):
        # Fetch related Trade details
        try:
            trade_instance = Trade.objects.get(id=obj.trn.id)  # Access related Trade
            return TradeSerializer(trade_instance).data
        except Trade.DoesNotExist:
            return None  # Or handle it as needed

    def get_prepay_details(self, obj):
        # Fetch related PrePayment details
        try:
            prepayment_instance = PrePayment.objects.get(trn=obj.trn)
            return PrePaymentSerializer(prepayment_instance).data
        except PrePayment.DoesNotExist:
            return None  # Or handle it as needed
    
    def get_packingList_details(self, obj):
        try:
            instance = PackingList.objects.filter(sp=obj)
            return PackingListSerializer(instance,many=True).data
        except PackingList.DoesNotExist:
            return None

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)

        # Add serialized trade and prepayment details
        ret['trn'] = self.get_trade_details(instance)
        ret['prepayment'] = self.get_prepay_details(instance)
        ret['packingList'] = self.get_packingList_details(instance)

        return ret



class TradeReportSerializer(serializers.ModelSerializer):
    class Meta:
        model = Trade
        fields = '__all__'
    
    def get_trade_details(self, obj):
        # Fetch related Trade details
        try:
            # Make sure to query by the correct field, such as 'id'
            trade_instance = Trade.objects.get(id=obj.id)  # Access related Trade using 'id'
            return TradeSerializer(trade_instance).data
        except Trade.DoesNotExist:
            return None  # Or handle it as needed
    
    def get_presp_details(self, obj):
        # Fetch related PreSalePurchase details
        try:
            prepayment_instance = PreSalePurchase.objects.get(trn=obj.id)  # Use 'trn' for PreSalePurchase
            return PreSalePurchaseSerializer(prepayment_instance).data
        except PreSalePurchase.DoesNotExist:
            return None  # Or handle it as needed

    def get_prepay_details(self, obj):
        # Fetch related PrePayment details
        try:
            prepayment_instance = PrePayment.objects.get(trn=obj.id)  # Use 'trn' for PrePayment
            return PrePaymentSerializer(prepayment_instance).data
        except PrePayment.DoesNotExist:
            return None  # Or handle it as needed

    def get_sp_details(self, obj):
        # Fetch related SalesPurchase details
        sp_instances = obj.salespurchase_set.all()  # Get all related SalesPurchase instances
        return TradeReportSPSerializer(sp_instances, many=True).data

    def to_representation(self, instance):
        # Customize the representation of the instance
        ret = super().to_representation(instance)
        ret['trade'] = self.get_trade_details(instance)
        ret['presp'] = self.get_presp_details(instance)
        ret['pp'] = self.get_prepay_details(instance)
        ret['sp'] = self.get_sp_details(instance)
        ret['pl'] = self.get_pl_details(instance)
        return ret

    def get_pl_details(self, obj):
        # P&L records where this trade is the sales or the purchase side
        from django.db.models import Q
        from .pl_calc import pl_summary
        pls = PL.objects.filter(
            Q(sales_trn__trn=obj) | Q(purchase_trn__trn=obj)
        ).select_related('sales_trn__trn', 'purchase_trn__trn').distinct()
        return [pl_summary(pl) for pl in pls]


class InventoryDetailProductSerializer(serializers.ModelSerializer):
    # Include nested SalesPurchase details
    sp = SalesPurchaseSerializer(read_only=True)  # sp is the ForeignKey field in SalesPurchaseProduct

    class Meta:
        model = SalesPurchaseProduct
        fields = '__all__'  # Include all fields or specify specific ones
    
    def get_product_details(self, obj):
        try:
            instance = ProductName.objects.get(id=obj.product_name)
            return ProductNameSerializer(instance).data
        except ProductName.DoesNotExist:
            return None
        
    def to_representation(self, instance):
        ret = super().to_representation(instance)
        ret['productName'] = self.get_product_details(instance)
        return ret
    


class ExcelTradeSerializer(serializers.ModelSerializer):
    trade_extra_costs = TradeExtraCostSerializer(many=True, read_only=True)
    class Meta:
        model = Trade
        fields = '__all__'

    ## additional related info
    def get_company_details(self, obj):
        try:
            company_instance = Company.objects.get(id=obj.company)  
            return CompanySerializer(company_instance).data
        except Company.DoesNotExist:
            return None 

    def get_kyc_details(self, obj):
        try:
            kyc_instance = Kyc.objects.get(id=obj.customer_company_name)  # or use another field to identify the company
            return KycSerializer(kyc_instance).data
        except Kyc.DoesNotExist:
            return None
    
    def get_bank_details(self, obj):
        try:
            instance = Bank.objects.get(id=obj.bank_name_address)
            return BankSerializer(instance).data
        except Bank.DoesNotExist:
            return None
    def get_currency_details(self, obj):
        try:
            instance = Currency.objects.get(id=obj.currency_selection)
            return CurrencySerializer(instance).data
        except Currency.DoesNotExist:
            return None
    def get_payment_term_details(self, obj):
        try:
            instance = PaymentTerm.objects.get(id=obj.payment_term)
            return PaymentTermSerializer(instance).data
        except PaymentTerm.DoesNotExist:
            return None

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        ret['companyName'] = self.get_company_details(instance)
        ret['customer'] = self.get_kyc_details(instance)
        ret['bank'] = self.get_bank_details(instance)
        ret['currency'] = self.get_currency_details(instance)
        ret['paymentTerm'] = self.get_payment_term_details(instance)
        # ret['shipmentSize'] = self.get_container_details(instance)
        
        return ret
    

class ExcelTradeProductSerializer(serializers.ModelSerializer):
    class Meta:
        model = TradeProduct
        fields = '__all__'
        
    def get_trade_details(self, obj):
        try:
            instance = Trade.objects.get(id=obj.trade.id)
            return ExcelTradeSerializer(instance).data
        except Trade.DoesNotExist:
            return None
        
    def get_product_details(self, obj):
        try:
            instance = ProductName.objects.get(id=obj.product_name)
            return ProductNameSerializer(instance).data
        except ProductName.DoesNotExist:
            return None
    def get_supplier_details(self, obj):
        try:
            instance = Kyc.objects.get(id=obj.packaging_supplier)  # or use another field to identify the company
            return KycSerializer(instance).data
        except Kyc.DoesNotExist:
            return None
    def get_packing_details(self, obj):
        try:
            instance = Packing.objects.get(id=obj.mode_of_packing)  # or use another field to identify the company
            return PackingSerializer(instance).data
        except Packing.DoesNotExist:
            return None
    
    def get_ref_trn_details(self, obj):
        try:
            if obj.ref_trn != 'NA':
                instance = Trade.objects.get(trn=obj.ref_trn)  # or use another field to identify the company
                return instance.trn
        except Trade.DoesNotExist:
            return None
    
    def get_container_details(self, obj):
        try:
            instance = ShipmentSize.objects.get(id=obj.container_shipment_size)
            return ShipmentSizeSerializer(instance).data
        except ShipmentSize.DoesNotExist:
            return None
    

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
       
        # Add the serialized company details to the response
        ret['productName'] = self.get_product_details(instance)
        ret['supplier'] = self.get_supplier_details(instance)
        ret['packing'] = self.get_packing_details(instance)
        ret['refTrn'] = self.get_ref_trn_details(instance)
        ret['shipmentSize'] = self.get_container_details(instance)
        ret['trade']=self.get_trade_details(instance)

        return ret
    



class ExcelSalesPurchaseSerializer(serializers.ModelSerializer):
   
    class Meta:
        model = SalesPurchase
        fields = '__all__'
    
    def get_trade_details(self, obj):
        # Fetch company details manually
        try:
            # Assuming `company` field in `Trade` contains company name or ID
            instance = Trade.objects.get(id=obj.trn.id)  # or use another field to identify the company
            return TradeSerializer(instance).data
        except Trade.DoesNotExist:
            return None  # Or handle it as needed

    def get_prepay_details(self, obj):
        # Fetch company details manually
        try:
            # Assuming `company` field in `Trade` contains company name or ID
            instance = PrePayment.objects.get(trn=obj.trn)  # or use another field to identify the company
            return PrePaymentSerializer(instance).data
        except PrePayment.DoesNotExist:
            return None  # Or handle it as needed
    
    def get_packingList_details(self, obj):
        try:
            instance = PackingList.objects.filter(sp=obj)
            return PackingListSerializer(instance,many=True).data
        except PackingList.DoesNotExist:
            return None
        

    def to_representation(self, instance):
        # Call the parent's `to_representation` method
        ret = super().to_representation(instance)
        
        # Add the serialized company details to the response
        ret['trn'] = self.get_trade_details(instance)
        ret['prepayment'] = self.get_prepay_details(instance)
        ret['packingList'] = self.get_packingList_details(instance)
        return ret

class ExcelSalesPurchaseProductSerializer(serializers.ModelSerializer):
    class Meta:
        model = SalesPurchaseProduct
        # fields = '__all__'
        exclude = ['pending_qty']
    
    def get_sp_details(self, obj):
        try:
            instance = SalesPurchase.objects.get(id=obj.sp.id)
            return ExcelSalesPurchaseSerializer(instance).data
        except SalesPurchase.DoesNotExist:
            return None
        
    def get_product_details(self, obj):
        try:
            instance = ProductName.objects.get(id=obj.product_name)
            return ProductNameSerializer(instance).data
        except ProductName.DoesNotExist:
            return None
        
    def to_representation(self, instance):
        ret = super().to_representation(instance)
        ret['productName'] = self.get_product_details(instance)
        ret['sp'] = self.get_sp_details(instance)
        return ret
    