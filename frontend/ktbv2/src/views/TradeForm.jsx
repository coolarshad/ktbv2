import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import axios from '../axiosConfig';
import { useParams, useNavigate } from 'react-router-dom';
import Select from 'react-select';
import debounce from 'lodash.debounce';
import { toast } from 'react-toastify';
import { capitalizeKey, BASE_URL, hasPermission, canUserDeleteApproved } from '../utils';
import { format2Dec, format4Dec } from '../dateUtils';
import DateInputWithIcon from '../components/DateInputWithIcon';
import MultiUserSelector from '../components/MultiUserSelector';

const TradeForm = ({ mode = 'add' }) => {
    const { user } = useAuth();

    const { id } = useParams();
    const navigate = useNavigate();
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Singapore' });

    const [isContractBalanceQtyReadOnly, setIsContractBalanceQtyReadOnly] = useState(false);
    const [validationErrors, setValidationErrors] = useState({});


    const initialFormData = {
        company: '',
        trd: today,
        trn: '',
        trade_type: '',
        trade_category: '',
        country_of_origin: '',
        customer_company_name: '',
        address: '',

        currency_selection: '',
        exchange_rate: '',

        commission_agent: '',
        contract_value: '',
        payment_term: '',
        advance_value_to_receive: '',

        commission_value: '',
        logistic_provider: '',
        estimated_logistic_cost: '',
        logistic_cost_tolerence: '',
        // logistic_cost_remarks: '',
        bank_name_address: '',
        account_number: '',
        swift_code: '',
        incoterm: '',
        pod: '',
        pol: '',
        eta: '',
        etd: '',
        remarks: '',
        trader_name: '',
        insurance_policy_number: '',

        shipper_in_bl: '',
        consignee_in_bl: '',
        notify_party_in_bl: '',

        // container_shipment_size: '',
        bl_fee: '',
        bl_fee_remarks: '',
        tradeProducts: [
            {
                // product_code_ref: 'NA',
                product_code: '',
                product_name: '',
                product_name_for_client: '',
                loi: null,
                specs: null,
                hs_code: '',
                total_contract_qty: '',
                total_contract_qty_unit: '',
                tolerance: '',
                contract_balance_qty: '',
                contract_balance_qty_unit: '',
                trade_qty: '',
                trade_qty_unit: '',
                selected_currency_rate: '',
                rate_in_usd: '',
                product_value: '',
                markings_in_packaging: '',
                packaging_supplier: '',
                mode_of_packing: '',
                rate_of_each_packing: '',
                qty_of_packing: '',
                total_packing_cost: '',
                commission_rate: '',
                total_commission: '',
                ref_product_code: '',
                ref_trn: '',
                ref_balance: '',
                container_shipment_size: '',
                logistic: '',
                logistic_remark: '',
                isContractReadOnly: false,
            }
        ],
        tradeExtraCosts: [
            {
                extra_cost: '',
                extra_cost_remarks: ''
            }
        ],
        notifiedUsers: [],
        notification_message: '',
    };
    const [formData, setFormData] = useState(initialFormData);

    const tradeTypeOptions = ['Sales', 'Purchase'];
    // Category saved on the server when the trade was loaded (update mode)
    const loadedCategoryRef = useRef('');
    const isCancelCategory = (category) => (category || '').toLowerCase().includes('cancel');

    // Cancelling acts like deleting the trade, so it needs the same permission as Delete.
    // Cancel options are not offered when creating a trade.
    const tradeDeletePerms = ['delete_trade_approval', 'delete_trade_approved'];
    const canCancelTrade = mode === 'update' && (
        (formData.reviewed || formData.approved)
            ? canUserDeleteApproved(user, tradeDeletePerms)
            : hasPermission(user, tradeDeletePerms)
    );
    const tradeCategoryOptions = canCancelTrade || isCancelCategory(formData.trade_category)
        ? ['Sales', 'Sales Cancel', 'Purchase', 'Purchase Cancel']
        : ['Sales', 'Purchase'];

    const [companyOptions, setCompanyOptions] = useState([]);
    const [customerOptions, setCustomerOptions] = useState([]);
    const [paymentTermOptions, setPaymentTermOptions] = useState([]);
    const [bankNameOptions, setBankNameOptions] = useState([]);
    const [unitOptions, setUnitOptions] = useState([]);
    const [productNameOptions, setProductNameOptions] = useState([]);
    const [packingOptions, setPackingOptions] = useState([]);
    const [shipmentSizeOptions, setShipmentSizeOptions] = useState([]);
    const [currencyOptions, setCurrencyOptions] = useState([]);
    const [salesTrace, setSalesTrace] = useState([]);
    const [purchaseTrace, setPurchaseTrace] = useState([]);
    const [refProductOptions, setRefProductOptions] = useState([]);

    // Function to fetch data
    const fetchData = async (url, setStateFunction) => {
        try {
            const response = await axios.get(url);
            setStateFunction(response.data);
        } catch (error) {
            console.error(`Error fetching data from ${url}:`, error);
        }
    };

    // Combined useEffect for all API calls
    useEffect(() => {
        fetchData('/trademgt/kyc/?approve1=true&approve2=true', setCustomerOptions);
        fetchData('/trademgt/company', setCompanyOptions);
        fetchData('/trademgt/payment-terms', setPaymentTermOptions);
        fetchData('/trademgt/bank', setBankNameOptions);
        fetchData('/trademgt/unit', setUnitOptions);
        fetchData('/trademgt/packings', setPackingOptions);
        fetchData('/trademgt/product-names', setProductNameOptions);
        fetchData('/trademgt/currencies', setCurrencyOptions);
        fetchData('/trademgt/shipment-sizes', setShipmentSizeOptions);
        // fetchData('/trademgt/purchase-product-trace', setPurchaseTrace);
        // fetchData('/trademgt/sales-product-trace', setSalesTrace);
        // fetchData('/trademgt/refproductcode', setRefProductOptions);
    }, []);

    const [hasDraft, setHasDraft] = useState(false);

    useEffect(() => {
        if (mode === 'add') {  // Only pre-fill for new forms
            const savedDraft = localStorage.getItem('tradeDraft');
            if (savedDraft) {
                setHasDraft(true);
            }
        }
    }, [mode]);

    const [tradeOptions, setTradeOptions] = useState([]);
    const [tradesList, setTradesList] = useState([]);
    useEffect(() => {
        // Fetch all trades to populate the relatedTrades options
        axios.get('/trademgt/trades?reviewed=true&exclude_cancelled=true')
            .then(response => {
                setTradesList(response.data);
                const options = response.data.map(trade => ({
                    value: trade.trn,
                    label: trade.trn, // Use trade.trn or any other field you want to display
                }));
                setTradeOptions(options);
            })
            .catch(error => {
                console.error('Error fetching trades', error);
            });
    }, []);

    useEffect(() => {
        if (!formData.trade_type || formData.trade_type == '') return;

        axios.get('/trademgt/refproductcode', {
            params: {
                trade_type: formData.trade_type
            }
        })
            .then(response => {
                setRefProductOptions(response.data);  // Assuming product_codes is a list
            })
            .catch(error => {
                console.error('Error fetching product codes', error);
            });
    }, [formData.trade_type]);

    useEffect(() => {
        if (formData.trade_type === 'Purchase' && bankNameOptions.length > 0) {
            const naBank = bankNameOptions.find((bank) => bank.name?.trim().toUpperCase() === 'NA');
            if (naBank) {
                if (mode === 'add' && (!formData.bank_name_address || formData.bank_name_address === '')) {
                    setFormData((prev) => ({
                        ...prev,
                        bank_name_address: naBank.id,
                        swift_code: naBank.swift_code || 'NA',
                        account_number: naBank.account_number || 'NA',
                    }));
                    setValidationErrors((prev) => {
                        const next = { ...prev };
                        delete next.bank_name_address;
                        delete next.swift_code;
                        delete next.account_number;
                        return next;
                    });
                }
            }
        }
    }, [formData.trade_type, bankNameOptions, mode]);

    useEffect(() => {
        if (mode === 'update' && id) {
            // Fetch existing trade data for update
            axios.get(`/trademgt/trades/${id}`)
                .then(async response => {
                    const data = response.data;

                    // Fetch reference balances for existing products in parallel
                    const updatedProducts = await Promise.all((data.tradeProducts || []).map(async (product) => {
                        if (product.ref_trn && product.ref_trn !== 'NA' && product.ref_product_code && product.ref_product_code !== 'NA') {
                            try {
                                const balanceResponse = await axios.get(`/trademgt/product-balance`, {
                                    params: {
                                        trn: product.ref_trn,
                                        trade_type: data.trade_type,
                                        ref_product_code: product.ref_product_code,
                                        current_trade_id: id,
                                    }
                                });
                                return {
                                    ...product,
                                    ref_balance: balanceResponse.data.ref_balance,
                                };
                            } catch (e) {
                                console.error('Error fetching initial ref balance:', e);
                                return { ...product, ref_balance: 'NA' };
                            }
                        }
                        return { ...product, ref_balance: '' };
                    }));

                    const to4Dec = (val) => (val !== undefined && val !== null && val !== '' && !isNaN(Number(val))) ? Number(val).toFixed(4) : (val ?? '');
                    const to2Dec = (val) => (val !== undefined && val !== null && val !== '' && !isNaN(Number(val))) ? Number(val).toFixed(2) : (val ?? '');

                    const isTradeApproved = Boolean(data.approved);

                    const formattedProducts = (updatedProducts || []).map(product => {
                        const canEditContractQty = product.can_edit_total_contract_qty !== undefined
                            ? Boolean(product.can_edit_total_contract_qty)
                            : !isTradeApproved;

                        return {
                            ...product,
                            isContractReadOnly: !canEditContractQty,
                            contract_qty_lock_reason: product.contract_qty_lock_reason || '',
                            total_contract_qty: to4Dec(product.total_contract_qty),
                            contract_balance_qty: to4Dec(product.contract_balance_qty),
                            trade_qty: to4Dec(product.trade_qty),
                            qty_of_packing: to4Dec(product.qty_of_packing),
                            selected_currency_rate: to4Dec(product.selected_currency_rate),
                            rate_in_usd: to4Dec(product.rate_in_usd),
                            rate_of_each_packing: to4Dec(product.rate_of_each_packing),
                            commission_rate: to4Dec(product.commission_rate),
                            tolerance: to2Dec(product.tolerance),
                            product_value: to2Dec(product.product_value),
                            total_packing_cost: to2Dec(product.total_packing_cost),
                            total_commission: to2Dec(product.total_commission),
                            logistic: to2Dec(product.logistic),
                        };
                    });

                    setIsContractBalanceQtyReadOnly(!formattedProducts.some(p => !p.isContractReadOnly));
                    loadedCategoryRef.current = data.trade_category || '';

                    setFormData(prevData => ({
                        ...prevData,
                        ...data,
                        exchange_rate: to4Dec(data.exchange_rate),
                        contract_value: to2Dec(data.contract_value),
                        advance_value_to_receive: to2Dec(data.advance_value_to_receive),
                        commission_value: to2Dec(data.commission_value),
                        estimated_logistic_cost: to2Dec(data.estimated_logistic_cost),
                        logistic_cost_tolerence: to2Dec(data.logistic_cost_tolerence),
                        bl_fee: to2Dec(data.bl_fee),
                        tradeProducts: formattedProducts,
                    }));
                })
                .catch(error => {
                    console.error('There was an error fetching the trade data!', error);
                });
        }
    }, [mode, id]);


    useEffect(() => {
        // Calculate contract value and product value whenever exchange_rate changes
        if (formData.exchange_rate) {
            const updatedTradeProducts = formData.tradeProducts.map(product => {
                const qty = parseFloat(product.trade_qty) || 0;
                const rate = parseFloat(product.rate_in_usd) || 0;
                return {
                    ...product,
                    product_value: (qty * rate).toFixed(2)
                };
            });
            const selectedTerm = paymentTermOptions?.find((term) => term.id == formData.payment_term);
            const updatedContractValue = updatedTradeProducts.reduce((acc, product) => acc + (parseFloat(product.product_value) || 0), 0);
            const commissionValue = updatedTradeProducts.reduce((acc, product) => acc + (parseFloat(product.total_commission) || 0), 0);
            setFormData(prevState => ({
                ...prevState,
                contract_value: updatedContractValue.toFixed(2),
                commission_value: commissionValue.toFixed(2),
                tradeProducts: updatedTradeProducts,
                advance_value_to_receive: ((selectedTerm?.advance_in_percentage / 100) * updatedContractValue).toFixed(2) || 0
            }));
        }
    }, [formData.exchange_rate]);

    const handleUserSelect = (users) => {
        setFormData(prev => ({ ...prev, notifiedUsers: users }));
    };

    // Debounced function to call the API
    const fetchProductDetails = useCallback(

        // debounce(async (index,product_code_ref, productCode) => {
        debounce(async (index, productCode) => {
            // console.log('========',product_code_ref,productCode)
            try {
                let response;


                //   response = await axios.get(`/trademgt/sales-product-trace/?product_code=${productCode}&first_trn=${product_code_ref}`);
                response = await axios.get(`/trademgt/product-trace/?product_code=${productCode}&trade_type=${formData.trade_type}`);

                if (response.status === 200) {
                    const { data } = response;
                    if (Array.isArray(data) && data.length > 0) {
                        setFormData((prevState) => {
                            const updatedProducts = [...prevState.tradeProducts];
                            if (updatedProducts[index]) {
                                updatedProducts[index].total_contract_qty = data[0]?.total_contract_qty; // Example field
                                updatedProducts[index].contract_balance_qty = data[0]?.contract_balance_qty; // Example field
                                updatedProducts[index].isContractReadOnly = true;
                                updatedProducts[index].contract_qty_lock_reason = "Cannot update Total Contract Qty: Another trade already exists for this product code.";
                            }
                            setIsContractBalanceQtyReadOnly(true);
                            return { ...prevState, tradeProducts: updatedProducts };
                        });
                    } else {
                        setFormData((prevState) => {
                            const updatedProducts = [...prevState.tradeProducts];
                            if (updatedProducts[index]) {
                                updatedProducts[index].isContractReadOnly = false;
                                updatedProducts[index].contract_qty_lock_reason = "";
                            }
                            return { ...prevState, tradeProducts: updatedProducts };
                        });
                        setIsContractBalanceQtyReadOnly(false);
                    }

                } else {
                    setFormData((prevState) => {
                        const updatedProducts = [...prevState.tradeProducts];
                        if (updatedProducts[index]) {
                            updatedProducts[index].isContractReadOnly = false;
                            updatedProducts[index].contract_qty_lock_reason = "";
                        }
                        return { ...prevState, tradeProducts: updatedProducts };
                    });
                    setIsContractBalanceQtyReadOnly(false);
                    console.error('Error fetching product details:', response.statusText);
                }
            } catch (error) {
                console.error('Error fetching product details:', error.message);
            }
        }, 500), // Debounce delay in milliseconds
        [formData.trade_type] // Dependency array
    );

    const calculateAdvanceValue = (contractValue, selectedTerm) => {
        if (!contractValue || !selectedTerm?.advance_in_percentage) return 0;
        return ((selectedTerm.advance_in_percentage / 100) * contractValue).toFixed(2);
    };

    useEffect(() => {
        const selectedTerm = paymentTermOptions.find((term) => term.id == formData.payment_term);
        if (formData.contract_value && selectedTerm) {
            setFormData((prevState) => ({
                ...prevState,
                advance_value_to_receive: calculateAdvanceValue(prevState.contract_value, selectedTerm)
            }));
        }
    }, [formData.contract_value]);

    const handleChange = async (e, index, section) => {
        const rawValue = e.target.value;
        const value = typeof rawValue === 'string' ? rawValue.replace(/\u00a0/g, ' ') : rawValue;
        const { name, type, files } = e.target;

        if (type === 'file') {
            setFormData((prevState) => {
                const updatedProducts = [...prevState.tradeProducts];
                updatedProducts[index][name] = files[0];
                return { ...prevState, tradeProducts: updatedProducts };
            });
        } else {
            // Get the product's product_code and product_name based on the index
            const product = formData.tradeProducts[index];
            const prod_code = product?.product_code;
            const trade_type = formData.trade_type;
            const ref_product_code = product?.ref_product_code;

            if (name === 'ref_trn' && value && value !== 'NA' && ref_product_code && ref_product_code !== 'NA') {
                try {
                    const response = await axios.get(`/trademgt/product-balance`, {
                        params: {
                            trn: value,
                            trade_type: trade_type,
                            ref_product_code: ref_product_code,
                            current_trade_id: mode === 'update' ? id : undefined,
                        }
                    });

                    if (response.status === 200) {
                        const { ref_balance } = response.data;
                        setFormData((prevState) => {
                            const updatedProducts = [...prevState.tradeProducts];
                            updatedProducts[index].ref_balance = ref_balance;
                            return { ...prevState, tradeProducts: updatedProducts };
                        });
                    } else {
                        console.error('Error fetching ref balance:', response.statusText);
                    }
                } catch (error) {
                    console.error('API Error:', error.message);
                }
            } else if (name === 'ref_trn' && value === 'NA') {
                setFormData((prevState) => {
                    const updatedProducts = [...prevState.tradeProducts];
                    updatedProducts[index].ref_balance = '';
                    return { ...prevState, tradeProducts: updatedProducts };
                });
            }

            if (name === 'company') {
                // When a company is selected, fetch the next counter value
                setFormData((prevState) => ({
                    ...prevState,
                    [name]: value,
                }));

                try {
                    const selectedCompany = companyOptions.find((company) => company.id == value);
                    if (selectedCompany) {
                        try {
                            const response = await axios.get(`/trademgt/companies/${selectedCompany.id}/next-counter/`);

                            // Check if the request was successful
                            if (response.status === 200) {
                                const data = response.data; // axios handles JSON parsing
                                setFormData((prevState) => ({
                                    ...prevState,
                                    trn: data.next_counter, // Auto-fill the TRN field with the next counter
                                }));
                            } else {
                                console.error('Error fetching the next counter:', response.statusText);
                            }
                        } catch (error) {
                            console.error('Error:', error.message);
                        }
                    }
                } catch (error) {
                    console.error('Error fetching next counter:', error);
                }
            } else if (name === 'customer_company_name') {
                const selectedCustomer = customerOptions.find((customer) => customer.id == value);

                setFormData((prevState) => ({
                    ...prevState,
                    [name]: value,
                    address: selectedCustomer?.regAddress || '',
                }));
            } else if (name === 'payment_term') {
                const selectedTerm = paymentTermOptions.find((term) => term.id == value);

                setFormData((prevState) => ({
                    ...prevState,
                    [name]: value,
                    advance_value_to_receive: ((selectedTerm?.advance_in_percentage / 100) * prevState?.contract_value).toFixed(2) || 0

                }));

            } else if (name === 'logistic_provider') {
                if (value.toLowerCase() == 'na') {
                    setFormData((prevState) => ({
                        ...prevState,
                        [name]: value,
                        estimated_logistic_cost: 0,
                        logistic_cost_tolerence: 0,
                        // logistic_cost_remarks:'NA',
                        bl_fee: 0,
                        bl_fee_remarks: 'NA'
                    }));
                }
                else {
                    setFormData((prevState) => ({
                        ...prevState,
                        [name]: value
                    }));
                }

            } else if (name === 'trade_type') {
                const isPurchase = value === 'Purchase';
                const naBank = isPurchase
                    ? bankNameOptions.find((bank) => bank.name?.trim().toUpperCase() === 'NA')
                    : null;

                setFormData((prevState) => {
                    const currentIsNaBank = prevState.bank_name_address &&
                        bankNameOptions.find((b) => b.id == prevState.bank_name_address)?.name?.trim().toUpperCase() === 'NA';

                    let updatedBankFields = {};
                    if (isPurchase && naBank) {
                        updatedBankFields = {
                            bank_name_address: naBank.id,
                            swift_code: naBank.swift_code || 'NA',
                            account_number: naBank.account_number || 'NA',
                        };
                    } else if (!isPurchase && currentIsNaBank) {
                        updatedBankFields = {
                            bank_name_address: '',
                            swift_code: '',
                            account_number: '',
                        };
                    }

                    return {
                        ...prevState,
                        [name]: value,
                        ...updatedBankFields,
                    };
                });

                if (isPurchase && naBank) {
                    setValidationErrors((prev) => {
                        const next = { ...prev };
                        delete next.bank_name_address;
                        delete next.swift_code;
                        delete next.account_number;
                        return next;
                    });
                }
            } else if (name === 'bank_name_address') {
                const selectedBank = bankNameOptions.find((bank) => bank.id == value);

                setFormData((prevState) => ({
                    ...prevState,
                    [name]: value,
                    swift_code: selectedBank?.swift_code || '',
                    account_number: selectedBank?.account_number || '',
                }));
            } else if (section === 'products') {
                setFormData((prevState) => {
                    const updatedProducts = [...prevState.tradeProducts];
                    // updatedProducts[index][name] = value;
                    updatedProducts[index] = {
                        ...updatedProducts[index],
                        [name]: files ? files[0] : value // Store file if it's a file input
                    };

                    if (name === 'ref_product_code') {
                        updatedProducts[index].ref_trn = '';
                        updatedProducts[index].ref_balance = '';
                    }


                    if (name === 'product_code') {
                        if (value) {
                            fetchProductDetails(index, value);
                        } else {
                            updatedProducts[index].isContractReadOnly = false;
                            setIsContractBalanceQtyReadOnly(false);
                        }
                    }
                    if (name === 'total_contract_qty') {
                        updatedProducts[index].contract_balance_qty = value;
                    }
                    if (name === 'contract_balance_qty') {
                        updatedProducts[index].total_contract_qty = value;
                    }
                    if (name === 'commission_rate') {
                        const trade_qty = parseFloat(updatedProducts[index].trade_qty) || 0;
                        updatedProducts[index].total_commission = (value * trade_qty).toFixed(2);
                    }
                    // Check if the changed field is one of the synchronized dropdowns
                    if (name === 'total_contract_qty_unit' || name === 'contract_balance_qty_unit' || name === 'trade_qty_unit') {
                        // Update both fields to the same value
                        updatedProducts[index].total_contract_qty_unit = value;
                        updatedProducts[index].contract_balance_qty_unit = value;
                        updatedProducts[index].trade_qty_unit = value;
                    }
                    if (name === 'qty_of_packing' || name === 'rate_of_each_packing') {

                        const rate = parseFloat(updatedProducts[index].rate_of_each_packing) || 0;
                        const qty = parseFloat(updatedProducts[index].qty_of_packing) || 0;

                        // Calculate total packing cost
                        updatedProducts[index].total_packing_cost = (rate * qty).toFixed(2);
                    }
                    if (name === 'trade_qty' || name === 'selected_currency_rate') {
                        const trade_qty = parseFloat(updatedProducts[index].trade_qty) || 0;
                        const selected_currency_rate = parseFloat(updatedProducts[index].selected_currency_rate) || 0;

                        updatedProducts[index].rate_in_usd = (selected_currency_rate * parseFloat(prevState.exchange_rate || 1)).toFixed(4);
                        updatedProducts[index].product_value = (parseFloat(updatedProducts[index].rate_in_usd) * trade_qty).toFixed(2);

                        const commission = parseFloat(updatedProducts[index].commission_rate) || 0;
                        updatedProducts[index].total_commission = (commission * trade_qty).toFixed(2);
                    }

                    const totalContractValue = updatedProducts.reduce((acc, product) => acc + (parseFloat(product.product_value) || 0), 0);
                    const commissionValue = updatedProducts.reduce((acc, product) => acc + (parseFloat(product.total_commission) || 0), 0);
                    const logisticValue = updatedProducts.reduce((acc, product) => acc + (parseFloat(product.logistic) || 0), 0);

                    return { ...prevState, tradeProducts: updatedProducts, contract_value: totalContractValue.toFixed(2), commission_value: commissionValue.toFixed(2), estimated_logistic_cost: logisticValue.toFixed(2) };
                });
            } else if (name === 'exchange_rate') {
                // When exchange_rate changes, update rate_in_usd for all products
                setFormData((prevState) => {
                    const exchange_rate = parseFloat(value) || 1;
                    const updatedProducts = prevState.tradeProducts.map((product) => {
                        const selected_currency_rate = parseFloat(product.selected_currency_rate) || 0;
                        const rate_in_usd = (selected_currency_rate * exchange_rate).toFixed(4);
                        const trade_qty = parseFloat(product.trade_qty) || 0;
                        return {
                            ...product,
                            rate_in_usd: rate_in_usd,
                            product_value: (parseFloat(rate_in_usd) * trade_qty).toFixed(2),
                        };
                    });

                    return {
                        ...prevState,
                        exchange_rate: value, // Update exchange rate
                        tradeProducts: updatedProducts
                    };
                });
            } else if (section === 'extraCosts') {
                setFormData((prevState) => {
                    const updatedExtraCosts = [...prevState.tradeExtraCosts];
                    updatedExtraCosts[index][name] = value;
                    return { ...prevState, tradeExtraCosts: updatedExtraCosts };
                });
            } else {
                setFormData((prevState) => ({
                    ...prevState,
                    [name]: value,
                }));
            }
        }
    };

    const handleAddProduct = () => {
        setFormData(prevState => ({
            ...prevState,
            tradeProducts: [
                ...prevState.tradeProducts,
                {
                    isContractReadOnly: false,
                    contract_qty_lock_reason: '',
                    product_code: '',
                    product_name: '',
                    product_name_for_client: '',
                    loi: null,
                    specs: null,
                    hs_code: '',
                    total_contract_qty: '',
                    total_contract_qty_unit: '',
                    tolerance: '',
                    contract_balance_qty: '',
                    contract_balance_qty_unit: '',
                    trade_qty: '',
                    trade_qty_unit: '',
                    selected_currency_rate: '',
                    rate_in_usd: '',
                    product_value: '',
                    markings_in_packaging: '',
                    packaging_supplier: '',
                    mode_of_packing: '',
                    rate_of_each_packing: '',
                    qty_of_packing: '',
                    total_packing_cost: '',
                    commission_rate: '',
                    total_commission: '',
                    ref_product_code: '',
                    ref_trn: '',
                    container_shipment_size: '',
                    logistic: '',
                    logistic_remark: '',
                }
            ]
        }));
    };

    const handleAddExtraCost = () => {
        setFormData(prevState => ({
            ...prevState,
            tradeExtraCosts: [
                ...prevState.tradeExtraCosts,
                {
                    extra_cost: '',
                    extra_cost_remarks: ''
                }
            ]
        }));
    };

    const handleRemoveProduct = (index) => {
        setFormData(prevState => ({
            ...prevState,
            tradeProducts: prevState.tradeProducts.filter((_, i) => i !== index)
        }));
    };

    const handleRemoveExtraCost = (index) => {
        setFormData(prevState => ({
            ...prevState,
            tradeExtraCosts: prevState.tradeExtraCosts.filter((_, i) => i !== index)
        }));
    };

    // const debouncedSubmit = useCallback(
    //     debounce((formDataToSend, config) => {
    //         if (mode === 'add') {
    //             axios.post('/trademgt/trades/', formDataToSend, config)
    //                 .then(response => {
    //                     console.log('Trade added successfully!', response.data);
    //                     localStorage.removeItem('tradeDraft');
    //                     navigate(-1);
    //                 })
    //                 .catch(error => {
    //                     console.error('There was an error adding the trade!', error);
    //                 });
    //         } else if (mode === 'update') {
    //             axios.put(`/trademgt/trades/${id}/`, formDataToSend, config)
    //                 .then(response => {
    //                     console.log('Trade updated successfully!', response.data);
    //                     navigate(-1);
    //                 })
    //                 .catch(error => {
    //                     console.error('There was an error updating the trade!', error);
    //                 });
    //         }
    //     }, 1000, { leading: true, trailing: false }), // 1 second delay, only execute first call
    //     [mode, id, navigate]
    // );
    const debouncedSubmit = useRef(
        debounce(async (formDataToSend, config) => {
            try {
                if (mode === 'add') {
                    await axios.post('/trademgt/trades/', formDataToSend, config);
                    localStorage.removeItem('tradeDraft');
                    toast.success('Trade added successfully!');
                    navigate(-1);
                } else if (mode === 'update') {
                    await axios.put(`/trademgt/trades/${id}/`, formDataToSend, config);
                    toast.success('Trade updated successfully!');
                    navigate(-1);
                }
            } catch (error) {
                console.error('Error saving trade:', error);
                let errorMsg = 'Error saving trade';
                if (error.response && error.response.data) {
                    console.error('Validation errors:', error.response.data);
                    if (typeof error.response.data === 'string') {
                        errorMsg = error.response.data;
                    } else if (error.response.data.error) {
                        errorMsg = error.response.data.error;
                    } else if (error.response.data.detail) {
                        errorMsg = error.response.data.detail;
                    } else {
                        errorMsg = JSON.stringify(error.response.data);
                    }
                } else if (error.message) {
                    errorMsg = error.message;
                }
                toast.error(errorMsg, { autoClose: 6000 });
                alert(errorMsg);
            } finally {
                submittingRef.current = false; // unlock
            }
        }, 1000, { leading: true, trailing: false })
    ).current;

    const submittingRef = useRef(false);

    const handleSubmit = (e) => {
        e.preventDefault();
        if (submittingRef.current) return;
        let errors = {};

        console.log("Submitting formData:", formData);  // Debug here
        // Define fields to skip validation for
        const skipValidation = [
            'loi',
            'specs',
            'relatedTrades',
            'approved_by',
            'ref_balance',
            'contract_qty_lock_reason',
            'isContractReadOnly',
            'can_edit_total_contract_qty',
        ];

        // Trade category validation rules
        const validCategories = {
            Sales: ['Sales', 'Sales Cancel'],
            Purchase: ['Purchase', 'Purchase Cancel'],
        };

        // Check each regular field for empty value (except files and those in skipValidation)
        for (const [key, value] of Object.entries(formData)) {
            if (!skipValidation.includes(key) && value === '') {
                errors[key] = `${capitalizeKey(key)} cannot be empty!`;
            }

        }

        // Validate trade_type and trade_category
        const { trade_type, trade_category } = formData;
        if (trade_type && trade_category) {
            const allowedCategories = validCategories[trade_type];
            if (!allowedCategories.includes(trade_category)) {
                errors.trade_category = `Invalid category for ${trade_type}.`;
            }
        }

        // Validate insurance_policy_number: must be 'NA' or > 8 alphanumeric characters
        if (!formData.insurance_policy_number || formData.insurance_policy_number.trim() === '') {
            errors.insurance_policy_number = 'Insurance Policy Number cannot be empty! (Enter "NA" if not applicable)';
        } else {
            const insVal = formData.insurance_policy_number.trim();
            const isNA = insVal.toUpperCase() === 'NA';
            const isValidAlphanumeric = insVal.length > 8 && /^[a-zA-Z0-9\-_/]+$/.test(insVal);
            if (!isNA && !isValidAlphanumeric) {
                errors.insurance_policy_number = 'Insurance Policy Number must be "NA" or more than 8 alphanumeric characters.';
            }
        }

        // A file counts only if it was picked in this session, or (update mode) is already
        // saved on the server. Anything else, e.g. the `{}` left by a JSON draft, is not a file.
        const hasFile = (file) =>
            file instanceof File || (mode === 'update' && typeof file === 'string' && file !== '');

        // Validate tradeProducts array fields but skip 'loi'
        formData.tradeProducts.forEach((product, index) => {
            if (!hasFile(product.specs)) {
                errors[`tradeProducts[${index}].specs`] = 'Specs is required';
            }

            for (const [key, value] of Object.entries(product)) {
                // Validate 'loi' only if 'product_name_for_client' is not 'NA' or 'na'
                if (key === 'product_name_for_client' && (value || '').trim().toLowerCase() !== 'na') {
                    if (!hasFile(product.loi)) {
                        errors[`tradeProducts[${index}].loi`] = 'LOI is required';
                    }
                }
                if (!skipValidation.includes(key) && value === '') {
                    errors[`tradeProducts[${index}].${key}`] = `${capitalizeKey(key)} cannot be empty!`;
                }
            }
        });

        // Validate tradeExtraCosts array fields (validate all or selectively skip some)
        formData.tradeExtraCosts.forEach((extraCost, index) => {
            for (const [key, value] of Object.entries(extraCost)) {
                if (!skipValidation.includes(key) && value === '') {
                    errors[`tradeExtraCosts[${index}].${key}`] = `${capitalizeKey(key)} cannot be empty!`;
                }
            }
        });

        // Validate notifiedUsers
        if (!formData.notifiedUsers || formData.notifiedUsers.length === 0) {
            errors.notifiedUsers = 'At least one notification recipient must be selected!';
        }

        // Validate customer KYC approval status
        if (formData.customer_company_name) {
            const isApproved = customerOptions.some(opt => String(opt.id) === String(formData.customer_company_name));
            if (!isApproved) {
                errors.customer_company_name = 'The selected customer is not approved for Approve 1 and Approve 2.';
            }
        }

        // Validate packaging supplier KYC approval status
        formData.tradeProducts.forEach((product, index) => {
            if (product.packaging_supplier) {
                const isApproved = customerOptions.some(opt => String(opt.id) === String(product.packaging_supplier));
                if (!isApproved) {
                    errors[`tradeProducts[${index}].packaging_supplier`] = 'The selected packaging supplier is not approved for Approve 1 and Approve 2.';
                }
            }
        });

        setValidationErrors(errors);

        if (Object.keys(errors).length > 0) {
            console.log(errors)
            return; // Don't proceed if there are validation errors
        } else {
            setValidationErrors({});
        }

        // Check if formData.tradeProducts is defined and is an array
        if (!Array.isArray(formData.tradeProducts) || formData.tradeProducts.length === 0) {
            alert('Trade Products data is missing or invalid!');
            return; // Stop form submission
        }

        // Validate Trade Quantity against Contract Balance Quantity
        const invalidProduct = formData.tradeProducts.find(product => {
            return Number(product.trade_qty) > Number(product.contract_balance_qty); // Ensure values are compared as numbers
        });

        if (invalidProduct) {
            alert(`Trade Quantity cannot be greater than Contract Balance Quantity for product index: ${formData.tradeProducts.indexOf(invalidProduct) + 1}`);
            return; // Stop form submission
        }

        // Validate Trade Quantity against Ref Balance
        const invalidRefBalanceProduct = formData.tradeProducts.find(product => {
            if (product.ref_balance === '' || product.ref_balance === 'NA') {
                return false; // Continue to the next product
            }
            // Otherwise, check if ref_balance is less than trade_qty
            return Number(product.ref_balance) < Number(product.trade_qty);
        });

        if (invalidRefBalanceProduct) {
            alert(`Trade Quantity cannot exceed the selected Reference TRN's remaining balance qty for product at item number: ${formData.tradeProducts.indexOf(invalidRefBalanceProduct) + 1}`);
            return; // Stop form submission
        }

        submittingRef.current = true;
        const formDataToSend = new FormData();

        // Append regular fields
        for (const [key, value] of Object.entries(formData)) {
            if (Array.isArray(value)) {
                if (value.length > 0 && typeof value[0] !== 'object') {
                    // Simple array (like notifiedUsers: [1,2,3])
                    value.forEach(item => {
                        formDataToSend.append(`${key}[]`, item);
                    });
                } else {
                    // Array of objects (like tradeProducts, tradeExtraCosts)
                    value.forEach((item, index) => {
                        for (const [subKey, subValue] of Object.entries(item)) {
                            if (subValue instanceof File) {
                                formDataToSend.append(`${key}[${index}].${subKey}`, subValue);
                            } else {
                                formDataToSend.append(`${key}[${index}].${subKey}`, subValue);
                            }
                        }
                    });
                }
            } else {
                formDataToSend.append(key, value);
            }

        }

        const config = {
            headers: {
                'Content-Type': 'multipart/form-data'
            }
        };

        // Cancelling works like Delete Trade and cannot be undone, so confirm first
        if (mode === 'update' && isCancelCategory(formData.trade_category) && !isCancelCategory(loadedCategoryRef.current)) {
            const confirmed = window.confirm(`Are you sure you want to cancel this trade (${formData.trade_category})? This cannot be undone.`);
            if (!confirmed) return;
        }

        // Call the debounced submit function instead of direct axios calls
        debouncedSubmit(formDataToSend, config);
    };

    // Clean up the debounced function when component unmounts
    useEffect(() => {
        return () => {
            debouncedSubmit.cancel();
        };
    }, [debouncedSubmit]);

    // Dynamically apply red border to invalid fields
    const getFieldErrorClass = (fieldName) => {
        return validationErrors[fieldName] ? 'border-red-500' : '';
    };



    const handleSelectChange = (selectedOptions) => {
        setFormData({
            ...formData,
            // relatedTrades: selectedOptions ? selectedOptions.map(option => option.value) : [],
        });
    };

    const handleClearForm = () => {
        setFormData(initialFormData);
        localStorage.removeItem('tradeDraft');  // Remove draft from localStorage when cleared
        setHasDraft(false);
    };
    // Files cannot be stored in a JSON draft, so they are always cleared and must be re-attached.
    const withoutFiles = (data) => ({
        ...data,
        tradeProducts: (data.tradeProducts || []).map(product => ({ ...product, loi: null, specs: null })),
    });
    const handleSaveDraft = () => {
        localStorage.setItem('tradeDraft', JSON.stringify(withoutFiles(formData)));
        setHasDraft(true);
        alert('Draft saved successfully! LOI and Specs files are not stored in drafts.');
    };
    const handleLoadDraft = async () => {
        const savedDraft = localStorage.getItem('tradeDraft');
        if (savedDraft) {
            try {
                const draftData = withoutFiles(JSON.parse(savedDraft));
                setFormData(draftData);
                setHasDraft(false);
                alert('Draft loaded successfully! Please attach the LOI and Specs files again.');

                if (draftData.company) {
                    try {
                        const response = await axios.get(`/trademgt/companies/${draftData.company}/next-counter/`);
                        if (response.status === 200) {
                            setFormData(prev => ({
                                ...prev,
                                trn: response.data.next_counter
                            }));
                        }
                    } catch (err) {
                        console.error('Error fetching fresh counter after draft load:', err);
                    }
                }
            } catch (err) {
                console.error('Failed to parse saved draft data:', err);
                alert('Failed to load draft due to corrupted data.');
            }
        }
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-6  w-full mx-auto">
            <h2 className="text-2xl mt-2 text-center">Trade Form</h2>

            {hasDraft && mode === 'add' && (
                <div className="bg-blue-50 border border-blue-200 text-blue-800 p-4 rounded mx-4 mb-2 flex justify-between items-center">
                    <span>You have a saved draft for this trade form. Do you want to load it?</span>
                    <button
                        type="button"
                        onClick={handleLoadDraft}
                        className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-1.5 rounded text-sm font-medium transition"
                    >
                        Load Draft
                    </button>
                </div>
            )}

            <div className="grid grid-cols-3 gap-4 p-4 ">
                <div>
                    <label htmlFor="trade_type" className="block text-sm font-medium text-gray-700">Select Trade Type</label>
                    <Select
                        options={tradeTypeOptions.map(option => ({ value: option, label: option }))}
                        value={formData.trade_type ? { value: formData.trade_type, label: formData.trade_type } : null}
                        onChange={(selectedOption) => handleChange({ target: { name: 'trade_type', value: selectedOption ? selectedOption.value : '' } })}
                        placeholder="Select Trade Type"
                        isSearchable
                        isClearable
                        className={`w-full col-span-2 ${getFieldErrorClass('trade_type')}`}
                    />
                    {validationErrors.trade_type && <p className="text-red-500">{validationErrors.trade_type}</p>}
                </div>

                <div>
                    <label htmlFor="company" className="block text-sm font-medium text-gray-700">Company</label>
                    <Select
                        options={companyOptions.map(option => ({ value: option.id, label: option.name }))}
                        value={formData.company ? { value: formData.company, label: companyOptions.find(opt => opt.id == formData.company)?.name || '' } : null}
                        onChange={(selectedOption) => handleChange({ target: { name: 'company', value: selectedOption ? selectedOption.value : '' } })}
                        placeholder="Select Company"
                        isSearchable
                        isClearable
                        className={`w-full col-span-3 ${getFieldErrorClass('company')}`}
                    />
                    {validationErrors.company && <p className="text-red-500">{validationErrors.company}</p>}
                </div>

                <div>
                    <label htmlFor="trd" className="block text-sm font-medium text-gray-700">Trade Reference Date</label>
                    <input
                        type="date"
                        name="trd"
                        value={formData.trd}
                        onChange={handleChange}
                        placeholder="Trade Date"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('trd')}`}
                        readOnly
                    />
                    {validationErrors.trd && <p className="text-red-500">{validationErrors.trd}</p>}
                </div>
                <div>
                    <label htmlFor="trd" className="block text-sm font-medium text-gray-700">Transaction Reference Number</label>
                    <input
                        type="text"
                        name="trn"
                        value={formData.trn}
                        onChange={handleChange}
                        placeholder="Transaction Reference Number"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('trn')}`}
                        readOnly={true}
                    />
                    {validationErrors.trn && <p className="text-red-500">{validationErrors.trn}</p>}
                </div>

                {/* Add other fields similarly */}

                <div>
                    <label htmlFor="trade_category" className="block text-sm font-medium text-gray-700">Select Trade Category</label>
                    <Select
                        options={tradeCategoryOptions.map(option => ({ value: option, label: option }))}
                        value={formData.trade_category ? { value: formData.trade_category, label: formData.trade_category } : null}
                        onChange={(selectedOption) => handleChange({ target: { name: 'trade_category', value: selectedOption ? selectedOption.value : '' } })}
                        placeholder="Select Trade Category"
                        isSearchable
                        isClearable
                        className={`w-full col-span-1 ${getFieldErrorClass('trade_category')}`}
                    />
                    {validationErrors.trade_category && <p className="text-red-500">{validationErrors.trade_category}</p>}
                </div>
                <div>
                    <label htmlFor="country_of_origin" className="block text-sm font-medium text-gray-700">Country of Origin</label>
                    <input
                        type="text"
                        name="country_of_origin"
                        value={formData.country_of_origin}
                        onChange={handleChange}
                        placeholder="Country of Origin"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('country_of_origin')}`}
                    />
                    {validationErrors.country_of_origin && <p className="text-red-500">{validationErrors.country_of_origin}</p>}
                </div>
                <div>
                    <label htmlFor="customer_company_name" className="block text-sm font-medium text-gray-700">Select Customer Company</label>
                    <Select
                        options={customerOptions.map(option => ({ value: option.id, label: option.name }))}
                        value={formData.customer_company_name ? { value: formData.customer_company_name, label: customerOptions.find(opt => opt.id == formData.customer_company_name)?.name || '' } : null}
                        onChange={(selectedOption) => handleChange({ target: { name: 'customer_company_name', value: selectedOption ? selectedOption.value : '' } })}
                        placeholder="Select Customer Company"
                        isSearchable
                        isClearable
                        className={`w-full col-span-1 ${getFieldErrorClass('customer_company_name')}`}
                    />
                    {validationErrors.customer_company_name && <p className="text-red-500">{validationErrors.customer_company_name}</p>}
                </div>
                <div>
                    <label htmlFor="address" className="block text-sm font-medium text-gray-700">Address</label>
                    <input
                        type="text"
                        name="address"
                        value={formData.address}
                        onChange={handleChange}
                        placeholder="Address"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('address')}`}
                        readOnly={true}
                    />
                    {validationErrors.address && <p className="text-red-500">{validationErrors.address}</p>}
                </div>



                <div>
                    <label htmlFor="currency_selection" className="block text-sm font-medium text-gray-700">Currency Selection</label>
                    <Select
                        options={currencyOptions.map(option => ({ value: option.id, label: option.name }))}
                        value={formData.currency_selection ? { value: formData.currency_selection, label: currencyOptions.find(opt => opt.id == formData.currency_selection)?.name || '' } : null}
                        onChange={(selectedOption) => handleChange({ target: { name: 'currency_selection', value: selectedOption ? selectedOption.value : '' } })}
                        placeholder="Select Currency"
                        isSearchable
                        isClearable
                        className={`w-full col-span-1 ${getFieldErrorClass('currency_selection')}`}
                    />
                    {validationErrors.currency_selection && <p className="text-red-500">{validationErrors.currency_selection}</p>}
                </div>
                <div>
                    <label htmlFor="exchange_rate" className="block text-sm font-medium text-gray-700">Exchange Rate</label>
                    <input
                        type="number"
                        step="0.01"
                        name="exchange_rate"
                        value={formData.exchange_rate}
                        onChange={handleChange}
                        placeholder="Exchange Rate"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('exchange_rate')}`}
                    />
                    {validationErrors.exchange_rate && <p className="text-red-500">{validationErrors.exchange_rate}</p>}
                </div>

                <div>
                    <label htmlFor="bank_name_address" className="block text-sm font-medium text-gray-700">Select Bank Name & Address</label>
                    <Select
                        options={bankNameOptions.map(option => ({ value: option.id, label: option.name }))}
                        value={formData.bank_name_address ? { value: formData.bank_name_address, label: bankNameOptions.find(opt => opt.id == formData.bank_name_address)?.name || '' } : null}
                        onChange={(selectedOption) => handleChange({ target: { name: 'bank_name_address', value: selectedOption ? selectedOption.value : '' } })}
                        placeholder="Select Bank Name & Address"
                        isSearchable
                        isClearable
                        className={`w-full col-span-1 ${getFieldErrorClass('bank_name_address')}`}
                    />
                    {validationErrors.bank_name_address && <p className="text-red-500">{validationErrors.bank_name_address}</p>}
                </div>
                <div>
                    <label htmlFor="account_number" className="block text-sm font-medium text-gray-700">Account Number</label>
                    <input
                        type="text"
                        name="account_number"
                        value={formData.account_number}
                        onChange={handleChange}
                        placeholder="Account Number"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('account_number')}`}
                        readOnly={true}
                    />
                    {validationErrors.account_number && <p className="text-red-500">{validationErrors.account_number}</p>}
                </div>
                <div>
                    <label htmlFor="swift_code" className="block text-sm font-medium text-gray-700">SWIFT Code</label>
                    <input
                        type="text"
                        name="swift_code"
                        value={formData.swift_code}
                        onChange={handleChange}
                        placeholder="SWIFT Code"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('swift_code')}`}
                        readOnly={true}
                    />
                    {validationErrors.swift_code && <p className="text-red-500">{validationErrors.swift_code}</p>}
                </div>
                <div>
                    <label htmlFor="incoterm" className="block text-sm font-medium text-gray-700">Incoterm</label>
                    <input
                        type="text"
                        name="incoterm"
                        value={formData.incoterm}
                        onChange={handleChange}
                        placeholder="Incoterm"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('incoterm')}`}
                    />
                    {validationErrors.incoterm && <p className="text-red-500">{validationErrors.incoterm}</p>}
                </div>

                <div>
                    <label htmlFor="pol" className="block text-sm font-medium text-gray-700">POL</label>
                    <input
                        type="text"
                        name="pol"
                        value={formData.pol}
                        onChange={handleChange}
                        placeholder="POL"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('pol')}`}
                    />
                    {validationErrors.pol && <p className="text-red-500">{validationErrors.pol}</p>}
                </div>
                <div>
                    <label htmlFor="pod" className="block text-sm font-medium text-gray-700">POD</label>
                    <input
                        type="text"
                        name="pod"
                        value={formData.pod}
                        onChange={handleChange}
                        placeholder="POD"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('pod')}`}
                    />
                    {validationErrors.pod && <p className="text-red-500">{validationErrors.pod}</p>}
                </div>


                <DateInputWithIcon
                    formData={formData}
                    handleChange={handleChange}
                    validationErrors={validationErrors}
                    fieldName="etd"
                    label="ETD"

                />

                <DateInputWithIcon
                    formData={formData}
                    handleChange={handleChange}
                    validationErrors={validationErrors}
                    fieldName="eta"
                    label="ETA"

                />

                <div>
                    <label htmlFor="trader_name" className="block text-sm font-medium text-gray-700">Trader Name</label>
                    <input
                        type="text"
                        name="trader_name"
                        value={formData.trader_name}
                        onChange={handleChange}
                        placeholder="Trader Name"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('trader_name')}`}
                    />
                    {validationErrors.trader_name && <p className="text-red-500">{validationErrors.trader_name}</p>}
                </div>
                <div>
                    <label htmlFor="insurance_policy_number" className="block text-sm font-medium text-gray-700">
                        Insurance Policy Number <span className="text-xs text-gray-500 font-normal">(&gt;8 alphanumeric chars, or &apos;NA&apos;)</span>
                    </label>
                    <input
                        type="text"
                        name="insurance_policy_number"
                        value={formData.insurance_policy_number}
                        onChange={handleChange}
                        placeholder="e.g. POL12345678 or NA"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('insurance_policy_number')}`}
                    />
                    {validationErrors.insurance_policy_number && <p className="text-red-500">{validationErrors.insurance_policy_number}</p>}
                </div>

                <div>
                    <label htmlFor="shipper_in_bl" className="block text-sm font-medium text-gray-700">Shipper in BL</label>
                    <input
                        type="text"
                        name="shipper_in_bl"
                        value={formData.shipper_in_bl}
                        onChange={handleChange}
                        placeholder="Shipper in BL"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('shipper_in_bl')}`}
                    />
                    {validationErrors.shipper_in_bl && <p className="text-red-500">{validationErrors.shipper_in_bl}</p>}
                </div>
                <div>
                    <label htmlFor="consignee_in_bl" className="block text-sm font-medium text-gray-700">Consignee in BL</label>
                    <input
                        type="text"
                        name="consignee_in_bl"
                        value={formData.consignee_in_bl}
                        onChange={handleChange}
                        placeholder="Consignee in BL"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('consignee_in_bl')}`}
                    />
                    {validationErrors.consignee_in_bl && <p className="text-red-500">{validationErrors.consignee_in_bl}</p>}
                </div>
                <div>
                    <label htmlFor="notify_party_in_bl" className="block text-sm font-medium text-gray-700">Notify Party in BL</label>
                    <input
                        type="text"
                        name="notify_party_in_bl"
                        value={formData.notify_party_in_bl}
                        onChange={handleChange}
                        placeholder="Notify Party in BL"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('notify_party_in_bl')}`}
                    />
                    {validationErrors.notify_party_in_bl && <p className="text-red-500">{validationErrors.notify_party_in_bl}</p>}
                </div>



            </div>

            <hr className="my-6" />

            {/* Trade Products Section */}
            <p className='text-center text-2xl gap-4 mb-4'>Products</p>
            <hr className="my-6" />
            <div >
                {formData.tradeProducts.map((product, index) => (
                    <>
                        <div key={index} className="grid grid-cols-3 gap-2 mb-4 justify-between items-end px-4 py-2">
                            <div>
                                <label htmlFor="product_code" className="block text-sm font-medium text-gray-700">Product Code</label>
                                <input
                                    type="text"
                                    name="product_code"
                                    value={product.product_code}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    onPaste={(e) => {
                                        const text = e.clipboardData?.getData('text');
                                        if (text && /\u00a0/.test(text)) {
                                            e.preventDefault();
                                            const cleanText = text.replace(/\u00a0/g, ' ');
                                            document.execCommand('insertText', false, cleanText);
                                        }
                                    }}
                                    placeholder="Product Code"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].product_code`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].product_code`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].product_code`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="product_name" className="block text-sm font-medium text-gray-700">Product Name</label>
                                <Select
                                    options={productNameOptions.map(option => ({ value: option.id, label: option.name }))}
                                    value={product.product_name ? { value: product.product_name, label: productNameOptions.find(opt => opt.id == product.product_name)?.name || '' } : null}
                                    onChange={(selectedOption) => handleChange({ target: { name: 'product_name', value: selectedOption ? selectedOption.value : '' } }, index, 'products')}
                                    placeholder="Select Product Name"
                                    isSearchable
                                    isClearable
                                    className={`w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].product_name`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].product_name`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].product_name`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="product_name_for_client" className="block text-sm font-medium text-gray-700">Product Name for Client</label>
                                <input
                                    type="text"
                                    name="product_name_for_client"
                                    value={product.product_name_for_client}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Product Name for Client"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].product_name_for_client`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].product_name_for_client`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].product_name_for_client`]}
                                    </p>
                                )}
                            </div>

                            <div>
                                <label htmlFor="file" className="block text-sm font-medium text-gray-700">LOI</label>
                                <input
                                    type="file"
                                    name="loi"
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    className="border border-gray-300 p-2 rounded w-full"
                                    disabled={(product.product_name_for_client || '').trim().toLowerCase() === 'na'}
                                />
                                {validationErrors[`tradeProducts[${index}].loi`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].loi`]}
                                    </p>
                                )}
                                {product.loi && typeof product.loi === 'string' && (
                                    <a
                                        href={product.loi.startsWith('http') ? product.loi : `${BASE_URL}${product.loi.startsWith('/') ? '' : '/'}${product.loi}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="block mt-1 text-xs text-blue-600 hover:underline"
                                    >
                                        View Current LOI
                                    </a>
                                )}
                            </div>
                            <div>
                                <label htmlFor="specs" className="block text-sm font-medium text-gray-700">Specs</label>
                                <input
                                    type="file"
                                    name="specs"
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    className={`border border-gray-300 p-2 rounded w-full ${getFieldErrorClass(`tradeProducts[${index}].specs`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].specs`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].specs`]}
                                    </p>
                                )}
                                {product.specs && typeof product.specs === 'string' && (
                                    <a
                                        href={product.specs.startsWith('http') ? product.specs : `${BASE_URL}${product.specs.startsWith('/') ? '' : '/'}${product.specs}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="block mt-1 text-xs text-blue-600 hover:underline"
                                    >
                                        View Current Specs
                                    </a>
                                )}
                            </div>
                            <div>
                                <label htmlFor="ref_product_code" className="block text-sm font-medium text-gray-700">Reference Product Code</label>
                                <Select
                                    options={[{ value: 'NA', label: 'NA' }, ...(refProductOptions?.map(option => ({ value: option.product_code, label: option.product_code })) || [])]}
                                    value={product.ref_product_code ? { value: product.ref_product_code, label: product.ref_product_code } : null}
                                    onChange={(selectedOption) => handleChange({ target: { name: 'ref_product_code', value: selectedOption ? selectedOption.value : '' } }, index, 'products')}
                                    placeholder="---"
                                    isSearchable
                                    isClearable
                                    className={`w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].ref_product_code`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].ref_product_code`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].ref_product_code`]}
                                    </p>
                                )}
                            </div>

                            <div>
                                <label htmlFor="ref_trn" className="block text-sm font-medium text-gray-700">
                                    Reference TRN
                                </label>
                                <Select
                                    options={[
                                        { value: 'NA', label: 'NA' },
                                        ...((product.ref_product_code && product.ref_product_code !== 'NA')
                                            ? tradesList
                                                .filter(trade =>
                                                    (formData.trade_type ? trade.trade_type !== formData.trade_type : true) &&
                                                    trade.trade_products &&
                                                    trade.trade_products.some(p => p.product_code === product.ref_product_code)
                                                )
                                                .map(trade => ({
                                                    value: trade.trn,
                                                    label: trade.trn,
                                                }))
                                            : (formData.trade_type
                                                ? tradesList
                                                    .filter(trade => trade.trade_type !== formData.trade_type)
                                                    .map(trade => ({
                                                        value: trade.trn,
                                                        label: trade.trn,
                                                    }))
                                                : tradeOptions))
                                    ]}
                                    value={product.ref_trn ? { value: product.ref_trn, label: product.ref_trn } : null}
                                    onChange={(selectedOption) => handleChange({ target: { name: 'ref_trn', value: selectedOption ? selectedOption.value : '' } }, index, 'products')}
                                    placeholder="---"
                                    isSearchable
                                    isClearable
                                    className={`w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].ref_trn`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].ref_trn`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].ref_trn`]}
                                    </p>
                                )}
                                {product.ref_trn && product.ref_trn !== 'NA' && product.ref_balance !== '' && product.ref_balance !== undefined && product.ref_balance !== null ? (
                                    <p className={`text-sm font-medium ${product.ref_balance === 'NA' ? 'text-red-500' : 'text-green-500'}`}>
                                        Reference Balance: {product.ref_balance === 'NA' ? 'NA' : format4Dec(product.ref_balance)}
                                    </p>
                                ) : ''}
                            </div>
                            <div>
                                <label htmlFor="hs_code" className="block text-sm font-medium text-gray-700">HS Code</label>
                                <input
                                    type="text"
                                    name="hs_code"
                                    value={product.hs_code}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="HS Code"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].hs_code`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].hs_code`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].hs_code`]}
                                    </p>
                                )}
                            </div>

                            <div>
                                <label htmlFor="total_contract_qty" className="block text-sm font-medium text-gray-700">Total Contract Qty</label>
                                <input
                                    type="number"
                                    step="0.0001"
                                    name="total_contract_qty"
                                    value={product.total_contract_qty}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Total Contract Qty"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].total_contract_qty`)} ${product.isContractReadOnly ? 'bg-gray-100 cursor-not-allowed' : ''}`}
                                    readOnly={Boolean(product.isContractReadOnly)}
                                    onClick={() => {
                                        if (product.isContractReadOnly && product.contract_qty_lock_reason) {
                                            toast.info(product.contract_qty_lock_reason);
                                        }
                                    }}
                                />
                                {product.isContractReadOnly && product.contract_qty_lock_reason && (
                                    <p className="text-xs text-gray-500 mt-1">{product.contract_qty_lock_reason}</p>
                                )}
                                {validationErrors[`tradeProducts[${index}].total_contract_qty`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].total_contract_qty`]}
                                    </p>
                                )}
                            </div>

                            <div>
                                <label htmlFor="total_contract_qty_unit" className="block text-sm font-medium text-gray-700">
                                    Total Contract Qty Unit
                                </label>
                                <Select
                                    options={unitOptions.map(option => ({ value: option.name, label: option.name }))}
                                    value={product.total_contract_qty_unit ? { value: product.total_contract_qty_unit, label: product.total_contract_qty_unit } : null}
                                    onChange={(selectedOption) => handleChange({ target: { name: 'total_contract_qty_unit', value: selectedOption ? selectedOption.value : '' } }, index, 'products')}
                                    placeholder="Select Unit"
                                    isSearchable
                                    isClearable
                                    className={`w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].total_contract_qty_unit`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].total_contract_qty_unit`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].total_contract_qty_unit`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="tolerance" className="block text-sm font-medium text-gray-700">Tolerance</label>
                                <input
                                    type="number"
                                    step="0.01"
                                    name="tolerance"
                                    value={product.tolerance}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Tolerance"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].tolerance`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].tolerance`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].tolerance`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="contract_balance_qty" className="block text-sm font-medium text-gray-700">Contract Balance Qty</label>
                                <input
                                    type="number"
                                    step="0.0001"
                                    name="contract_balance_qty"
                                    value={product.contract_balance_qty}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Contract Balance Qty"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].contract_balance_qty`)}`}
                                    readOnly={true}
                                />
                                {validationErrors[`tradeProducts[${index}].contract_balance_qty`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].contract_balance_qty`]}
                                    </p>
                                )}
                            </div>

                            <div>
                                <label htmlFor="contract_balance_qty_unit" className="block text-sm font-medium text-gray-700">
                                    Contract Balance Qty Unit
                                </label>
                                <Select
                                    options={unitOptions.map(option => ({ value: option.name, label: option.name }))}
                                    value={product.contract_balance_qty_unit ? { value: product.contract_balance_qty_unit, label: product.contract_balance_qty_unit } : null}
                                    onChange={(selectedOption) => handleChange({ target: { name: 'contract_balance_qty_unit', value: selectedOption ? selectedOption.value : '' } }, index, 'products')}
                                    placeholder="Select Unit"
                                    isSearchable
                                    isClearable
                                    className={`w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].contract_balance_qty_unit`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].contract_balance_qty_unit`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].contract_balance_qty_unit`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="trade_qty" className="block text-sm font-medium text-gray-700">Trade Qty</label>
                                <input
                                    type="number"
                                    step="0.0001"
                                    name="trade_qty"
                                    value={product.trade_qty}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Trade Qty"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].trade_qty`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].trade_qty`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].trade_qty`]}
                                    </p>
                                )}
                            </div>

                            <div>
                                <label htmlFor="trade_qty_unit" className="block text-sm font-medium text-gray-700">
                                    Trade Qty Unit
                                </label>
                                <Select
                                    options={unitOptions.map(option => ({ value: option.name, label: option.name }))}
                                    value={product.trade_qty_unit ? { value: product.trade_qty_unit, label: product.trade_qty_unit } : null}
                                    onChange={(selectedOption) => handleChange({ target: { name: 'trade_qty_unit', value: selectedOption ? selectedOption.value : '' } }, index, 'products')}
                                    placeholder="Select Unit"
                                    isSearchable
                                    isClearable
                                    className={`w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].trade_qty_unit`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].trade_qty_unit`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].trade_qty_unit`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="selected_currency_rate" className="block text-sm font-medium text-gray-700">Rate in Selected Currency</label>
                                <input
                                    type="number"
                                    step="0.01"
                                    name="selected_currency_rate"
                                    value={product.selected_currency_rate}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Rate"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].selected_currency_rate`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].selected_currency_rate`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].selected_currency_rate`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="rate_in_usd" className="block text-sm font-medium text-gray-700">Rate in USD</label>
                                <input
                                    type="number"
                                    step="0.01"
                                    name="rate_in_usd"
                                    value={product.rate_in_usd}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Rate in USD"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].rate_in_usd`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].rate_in_usd`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].rate_in_usd`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="product_value" className="block text-sm font-medium text-gray-700">Product Value</label>
                                <input
                                    type="number"
                                    step="0.01"
                                    name="product_value"
                                    value={product.product_value}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Product Value"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].product_value`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].product_value`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].product_value`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="mode_of_packing" className="block text-sm font-medium text-gray-700">Mode of Packing</label>
                                <Select
                                    options={packingOptions.map(option => ({ value: option.id, label: option.name }))}
                                    value={product.mode_of_packing ? { value: product.mode_of_packing, label: packingOptions.find(opt => opt.id == product.mode_of_packing)?.name || '' } : null}
                                    onChange={(selectedOption) => handleChange({ target: { name: 'mode_of_packing', value: selectedOption ? selectedOption.value : '' } }, index, 'products')}
                                    placeholder="Select Packing"
                                    isSearchable
                                    isClearable
                                    className={`w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].mode_of_packing`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].mode_of_packing`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].mode_of_packing`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="rate_of_each_packing" className="block text-sm font-medium text-gray-700">Rate of Each packing</label>
                                <input
                                    type="number"
                                    step="0.01"
                                    name="rate_of_each_packing"
                                    value={product.rate_of_each_packing}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Rate of Each packing"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].rate_of_each_packing`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].rate_of_each_packing`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].rate_of_each_packing`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="qty_of_packing" className="block text-sm font-medium text-gray-700">Qty of packing</label>
                                <input
                                    type="number"
                                    step="0.0001"
                                    name="qty_of_packing"
                                    value={product.qty_of_packing}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Qty of packing"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].qty_of_packing`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].qty_of_packing`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].qty_of_packing`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="total_packing_cost" className="block text-sm font-medium text-gray-700">Total Packing Cost</label>
                                <input
                                    type="number"
                                    step="0.01"
                                    name="total_packing_cost"
                                    value={product.total_packing_cost}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Total Packing Cost"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].total_packing_cost`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].total_packing_cost`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].total_packing_cost`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="packaging_supplier" className="block text-sm font-medium text-gray-700">Packaging Supplier</label>
                                <Select
                                    options={customerOptions.map(option => ({ value: option.id, label: option.name }))}
                                    value={product.packaging_supplier ? { value: product.packaging_supplier, label: customerOptions.find(opt => opt.id == product.packaging_supplier)?.name || '' } : null}
                                    onChange={(selectedOption) => handleChange({ target: { name: 'packaging_supplier', value: selectedOption ? selectedOption.value : '' } }, index, 'products')}
                                    placeholder="Select Supplier"
                                    isSearchable
                                    isClearable
                                    className={`w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].packaging_supplier`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].packaging_supplier`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].packaging_supplier`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="markings_in_packaging" className="block text-sm font-medium text-gray-700">Markings in Packaging</label>
                                <input
                                    type="text"
                                    name="markings_in_packaging"
                                    value={product.markings_in_packaging}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Markings in Packaging"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].markings_in_packaging`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].markings_in_packaging`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].markings_in_packaging`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="commission_rate" className="block text-sm font-medium text-gray-700">Commission Rate</label>
                                <input
                                    type="number"
                                    step="0.01"
                                    name="commission_rate"
                                    value={product.commission_rate}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Commission Rate"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].commission_rate`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].commission_rate`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].commission_rate`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="total_commission" className="block text-sm font-medium text-gray-700">Total Commission</label>
                                <input
                                    type="number"
                                    step="0.01"
                                    name="total_commission"
                                    value={product.total_commission}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Total Commission"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].total_commission`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].total_commission`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].total_commission`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="container_shipment_size" className="block text-sm font-medium text-gray-700">Container Shipment Size</label>
                                <Select
                                    options={shipmentSizeOptions.map(option => ({ value: option.id, label: option.name }))}
                                    value={product.container_shipment_size ? { value: product.container_shipment_size, label: shipmentSizeOptions.find(opt => opt.id == product.container_shipment_size)?.name || '' } : null}
                                    onChange={(selectedOption) => handleChange({ target: { name: 'container_shipment_size', value: selectedOption ? selectedOption.value : '' } }, index, 'products')}
                                    placeholder="Select Size"
                                    isSearchable
                                    isClearable
                                    className="w-full col-span-1"
                                />
                                {validationErrors[`tradeProducts[${index}].container_shipment_size`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].container_shipment_size`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="logistic" className="block text-sm font-medium text-gray-700">Logistic Cost</label>
                                <input
                                    type="number"
                                    step="0.01"
                                    name="logistic"
                                    value={product.logistic}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Logistic Cost"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].logistic`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].logistic`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].logistic`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="logistic_remarks" className="block text-sm font-medium text-gray-700">Logistic Remark</label>
                                <input
                                    type="text"
                                    name="logistic_remark"
                                    value={product.logistic_remark}
                                    onChange={(e) => handleChange(e, index, 'products')}
                                    placeholder="Logistic Remark"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeProducts[${index}].logistic_remark`)}`}
                                />
                                {validationErrors[`tradeProducts[${index}].logistic_remark`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeProducts[${index}].logistic_remark`]}
                                    </p>
                                )}
                            </div>


                            <div className="col-span-3 flex justify-end">
                                <button
                                    type="button"
                                    onClick={() => handleRemoveProduct(index)}
                                    className=" bg-red-500 text-white p-2 rounded"
                                >
                                    Remove Product
                                </button>
                            </div>

                        </div>
                        <hr />
                    </>
                ))}
                <div className="text-right">
                    <button
                        type="button"
                        onClick={handleAddProduct}
                        className="bg-green-500 text-white p-2 rounded mt-2"
                    >
                        Add Product
                    </button>
                </div>

            </div>

            <hr className="my-6" />
            <div className="grid grid-cols-3 gap-4 p-4 ">
                <div>
                    <label htmlFor="commission" className="block text-sm font-medium text-gray-700">Commission Agent</label>
                    <input
                        type="text"
                        name="commission_agent"
                        value={formData.commission_agent}
                        onChange={handleChange}
                        placeholder="Commission Agent"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('commission_agent')}`}
                    />
                    {validationErrors.commission_agent && <p className="text-red-500">{validationErrors.commission_agent}</p>}
                </div>

                <div>
                    <label htmlFor="commission_value" className="block text-sm font-medium text-gray-700">Commission Value</label>
                    <input
                        type="number"
                        step="0.01"
                        name="commission_value"
                        value={formData.commission_value}
                        onChange={handleChange}
                        placeholder="Commission Value"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('commission_value')}`}
                        readOnly={true}
                    />
                    {validationErrors.commission_value && <p className="text-red-500">{validationErrors.commission_value}</p>}
                </div>
                <div>
                    <label htmlFor="contract_value" className="block text-sm font-medium text-gray-700">Contract Value</label>
                    <input
                        type="number"
                        step="0.01"
                        name="contract_value"
                        value={formData.contract_value}
                        onChange={handleChange}
                        placeholder="Contract Value"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('contract_value')}`}
                        readOnly={true}
                    />
                    {validationErrors.contract_value && <p className="text-red-500">{validationErrors.contract_value}</p>}
                </div>
                <div>
                    <label htmlFor="payment_term" className="block text-sm font-medium text-gray-700">Select Payment Term</label>
                    <Select
                        options={paymentTermOptions.map(option => ({ value: option.id, label: option.name }))}
                        value={formData.payment_term ? { value: formData.payment_term, label: paymentTermOptions.find(opt => opt.id == formData.payment_term)?.name || '' } : null}
                        onChange={(selectedOption) => handleChange({ target: { name: 'payment_term', value: selectedOption ? selectedOption.value : '' } })}
                        placeholder="Select Payment Term"
                        isSearchable
                        isClearable
                        className={`w-full col-span-1 ${getFieldErrorClass('payment_term')}`}
                    />
                    {validationErrors.payment_term && <p className="text-red-500">{validationErrors.payment_term}</p>}
                </div>
                <div>
                    <label htmlFor="advance_value_to_receive" className="block text-sm font-medium text-gray-700">Advance Value to Receive</label>
                    <input
                        type="number"
                        step="0.01"
                        name="advance_value_to_receive"
                        value={formData.advance_value_to_receive}
                        onChange={handleChange}
                        placeholder="Advance Value to Receive"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('advance_value_to_receive')}`}
                        readOnly={true}
                    />
                    {validationErrors.advance_value_to_receive && <p className="text-red-500">{validationErrors.advance_value_to_receive}</p>}
                </div>
                <div>
                    <label htmlFor="logistic_provider" className="block text-sm font-medium text-gray-700">Logistic Provider</label>
                    <input
                        type="text"
                        name="logistic_provider"
                        value={formData.logistic_provider}
                        onChange={handleChange}
                        placeholder="Logistic Provider"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('logistic_provider')}`}
                    />
                    {validationErrors.logistic_provider && <p className="text-red-500">{validationErrors.logistic_provider}</p>}
                </div>
                <div>
                    <label htmlFor="logistic_provider" className="block text-sm font-medium text-gray-700">Estimated Logistic Cost</label>
                    <input
                        type="number"
                        step="0.01"
                        name="estimated_logistic_cost"
                        value={formData.estimated_logistic_cost}
                        onChange={handleChange}
                        placeholder="Estimated Logistic Cost"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('estimated_logistic_cost')}`}
                        // readOnly={formData.logistic_provider.toLocaleLowerCase() == 'na' ? true : false}
                        readOnly={true}
                    />
                    {validationErrors.estimated_logistic_cost && <p className="text-red-500">{validationErrors.estimated_logistic_cost}</p>}
                </div>
                <div>
                    <label htmlFor="logistic_cost_tolerence" className="block text-sm font-medium text-gray-700">Logistic Cost Tolerance(%)</label>
                    <input
                        type="number"
                        step="0.01"
                        name="logistic_cost_tolerence"
                        value={formData.logistic_cost_tolerence}
                        onChange={handleChange}
                        placeholder="Logistic Cost Tolerance"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('logistic_cost_tolerence')}`}
                        readOnly={formData.logistic_provider.toLocaleLowerCase() == 'na' ? true : false}
                    />
                    {validationErrors.logistic_cost_tolerence && <p className="text-red-500">{validationErrors.logistic_cost_tolerence}</p>}
                </div>
                {/* <div>
                    <label htmlFor="logistic_cost_remarks" className="block text-sm font-medium text-gray-700">Logistic Cost Remarks</label>
                    <input
                        type="text"
                        name="logistic_cost_remarks"
                        value={formData.logistic_cost_remarks}
                        onChange={handleChange}
                        placeholder="Logistic Cost Remarks"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('logistic_cost_remarks')}`}
                        readOnly={formData.logistic_provider.toLocaleLowerCase()=='na'?true:false}
                    />
                    {validationErrors.logistic_cost_remarks && <p className="text-red-500">{validationErrors.logistic_cost_remarks}</p>}
                </div> */}
                <div>
                    <label htmlFor="bl_fee" className="block text-sm font-medium text-gray-700">BL Fee</label>
                    <input
                        type="number"
                        step="0.01"
                        name="bl_fee"
                        value={formData.bl_fee}
                        onChange={handleChange}
                        placeholder="BL Fee"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('bl_fee')}`}
                        readOnly={formData.logistic_provider.toLocaleLowerCase() == 'na' ? true : false}
                    />
                    {validationErrors.bl_fee && <p className="text-red-500">{validationErrors.bl_fee}</p>}
                </div>
                <div>
                    <label htmlFor="bl_fee_remarks" className="block text-sm font-medium text-gray-700">BL Fee Remarks</label>
                    <input
                        type="text"
                        name="bl_fee_remarks"
                        value={formData.bl_fee_remarks}
                        onChange={handleChange}
                        placeholder="BL Fee Remarks"
                        className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass('bl_fee_remarks')}`}
                        readOnly={formData.logistic_provider.toLocaleLowerCase() == 'na' ? true : false}
                    />
                    {validationErrors.bl_fee_remarks && <p className="text-red-500">{validationErrors.bl_fee_remarks}</p>}
                </div>
                <div className='col-span-2'>
                    <label htmlFor="remarks" className="block text-sm font-medium text-gray-700">Remarks</label>
                    <input
                        type="text"
                        name="remarks"
                        value={formData.remarks}
                        onChange={handleChange}
                        placeholder="Remarks"
                        className={`border border-gray-300 p-2 rounded w-full col-span-2 ${getFieldErrorClass('remarks')}`}
                    />
                    {validationErrors.remarks && <p className="text-red-500">{validationErrors.remarks}</p>}
                </div>

            </div>
            <div className="grid grid-cols-3 gap-4 p-4 ">

            </div>
            <p className='text-center text-2xl gap-4 mb-4'>Extra Costs</p>
            <hr className="my-6" />
            <div className=''>
                {formData.tradeExtraCosts.map((extraCost, index) => (
                    <>
                        <div key={index} className="grid grid-cols-3 gap-4 mb-4 justify-between items-end px-4">
                            <div>
                                <label htmlFor="extra_cost" className="block text-sm font-medium text-gray-700">Extra Cost</label>
                                <input
                                    type="number"
                                    step="0.01"
                                    name="extra_cost"
                                    value={extraCost.extra_cost}
                                    onChange={(e) => handleChange(e, index, 'extraCosts')}
                                    placeholder="Extra Cost"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeExtraCosts[${index}].extra_cost`)}`}
                                />
                                {validationErrors[`tradeExtraCosts[${index}].extra_cost`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeExtraCosts[${index}].extra_cost`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="extra_cost_remarks" className="block text-sm font-medium text-gray-700">Extra Cost Remarks</label>
                                <input
                                    type="text"
                                    name="extra_cost_remarks"
                                    value={extraCost.extra_cost_remarks}
                                    onChange={(e) => handleChange(e, index, 'extraCosts')}
                                    placeholder="Extra Cost Remarks"
                                    className={`border border-gray-300 p-2 rounded w-full col-span-1 ${getFieldErrorClass(`tradeExtraCosts[${index}].extra_cost_remarks`)}`}
                                />
                                {validationErrors[`tradeExtraCosts[${index}].extra_cost_remarks`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`tradeExtraCosts[${index}].extra_cost_remarks`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <button
                                    type="button"
                                    onClick={() => handleRemoveExtraCost(index)}
                                    className=" bg-red-500 text-white p-2 rounded "
                                >
                                    Remove
                                </button>
                            </div>

                        </div>
                        <hr />
                    </>
                ))}
                <div className="text-right">
                    <button
                        type="button"
                        onClick={handleAddExtraCost}
                        className="bg-green-500 text-white p-2 rounded mt-2"
                    >
                        Add Another Extra Cost
                    </button>
                </div>
            </div>


            {/* MULTI-USER SELECTOR */}
            <MultiUserSelector
                selectedUsers={formData.notifiedUsers}
                onChange={handleUserSelect}
                message={formData.notification_message}
                onMessageChange={(val) => setFormData(prev => ({ ...prev, notification_message: val }))}
                isMessageRequired={true}
            />
            {validationErrors.notifiedUsers && (
                <span className="error-text text-red-500 block">{validationErrors.notifiedUsers}</span>
            )}
            {validationErrors.notification_message && (
                <span className="error-text text-red-500 block mt-1">{validationErrors.notification_message}</span>
            )}


            <div className='grid grid-cols-3 gap-4 mb-4'>
                {mode === 'add' ? (
                    <>
                        <button
                            type="button"
                            onClick={handleClearForm}
                            className="btn-clear bg-gray-500 text-white p-2 rounded col-span-1"
                        >
                            Clear
                        </button>

                        <button
                            type="button"
                            onClick={handleSaveDraft}
                            className="btn-draft bg-green-500 text-white p-2 rounded col-span-1"
                        >
                            Save as Draft
                        </button>

                        <button
                            type="submit"
                            className="bg-blue-500 text-white p-2 rounded col-span-1" disabled={submittingRef.current}
                        >
                            Add Trade
                        </button>
                    </>
                ) : (
                    <button
                        type="submit"
                        className="bg-blue-500 text-white p-2 rounded col-span-3" disabled={submittingRef.current}
                    >
                        Update Trade
                    </button>
                )}
            </div>

        </form>
    );
};

export default TradeForm;
