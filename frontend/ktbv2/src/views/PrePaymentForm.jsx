import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { useParams, useNavigate } from 'react-router-dom';
import axios from '../axiosConfig';
import { today, addDaysToDate, advanceToPay, advanceToReceive } from '../dateUtils';
import { capitalizeKey } from '../utils';
import DateInputWithIcon from '../components/DateInputWithIcon';
import MultiUserSelector from '../components/MultiUserSelector';
import debounce from 'lodash/debounce';
import Select from 'react-select';

const PrePaymentForm = ({ mode = 'add' }) => {
  const { user } = useAuth();
    const { id } = useParams();
    const navigate = useNavigate()

    const [validationErrors, setValidationErrors] = useState({});
    // Sample options for TRN dropdown
    const [trnOptions, setTrnOptions] = useState([]);
    const [data, setData] = useState(null);

    const [formData, setFormData] = useState({
        trn: '',
        adv_due_date: '',
        // as_per_pi_advance: '',
        lc_number: '',
        lc_opening_bank: '',
        advance_received: '',
        date_of_receipt: '',
        advance_paid: '',
        date_of_payment: '',
        lc_expiry_date: '',
        latest_shipment_date_in_lc: '',
        remarks: '',
        lcCopies: [{ name: '', lc_copy: null }],
        lcAmmendments: [{ name: '', lc_ammendment: null }],
        advanceTTCopies: [{ name: '', advance_tt_copy: null }],
        notifiedUsers: [],
        notification_message: ''
    });

    useEffect(() => {
        if (mode === 'update' && id) {
            axios.get(`/trademgt/pre-payments/${id}`)
                .then(response => {
                    const data = response.data;
                    setFormData(prevState => ({
                        ...prevState,
                        trn: data.trn.id,
                        adv_due_date: data.adv_due_date,
                        // as_per_pi_advance: data.as_per_pi_advance,
                        lc_number: data.lc_number,
                        lc_opening_bank: data.lc_opening_bank,
                        advance_received: data.advance_received,
                        date_of_receipt: data.date_of_receipt,
                        advance_paid: data.advance_paid,
                        date_of_payment: data.date_of_payment,
                        lc_expiry_date: data.lc_expiry_date,
                        latest_shipment_date_in_lc: data.latest_shipment_date_in_lc,
                        remarks: data.remarks,
                        lcCopies: data.lcCopies || [{ name: '', lc_copy: null }],
                        lcAmmendments: data.lcAmmendments || [{ name: '', lc_ammendment: null }],
                        advanceTTCopies: data.advanceTTCopies || [{ name: '', advance_tt_copy: null }]
                    }));
                    // Call the second API after the first one is complete
                    return axios.get(`/trademgt/prepay/${data.trn.id}`);
                })
                .then(response => {
                    setData(response.data)
                })
                .catch(error => {
                    console.error('There was an error fetching the data!', error);
                });
        }
    }, [mode, id]);

    //   useEffect(() => {
    //     if (data) {
    //         const calculatedAdvance = data.trade_type === 'Sales'
    //             ? advanceToReceive(data)
    //             : advanceToPay(data);

    //         setFormData(prevState => ({
    //             ...prevState,
    //             // as_per_pi_advance: calculatedAdvance || '',
    //             adv_due_date: data.presp.trade.paymentTerm.advance_within=='NA'?'NA':addDaysToDate(data.presp.doc_issuance_date,data.presp.trade.paymentTerm.advance_within)
    //         }));
    //     }
    // }, [data]);
    useEffect(() => {
        if (data) {
            const calculatedAdvance = data.trade_type === 'Sales'
                ? advanceToReceive(data)
                : advanceToPay(data);

            setFormData(prevState => ({
                ...prevState,
                adv_due_date: data.presp.trade.paymentTerm.advance_within === 'NA' ? 'NA' : addDaysToDate(data.presp.doc_issuance_date, data.presp.trade.paymentTerm.advance_within),
                ...(data.trade_type === 'Purchase'
                    ? {
                        advance_received: '0',
                        date_of_receipt: 'NA'
                    }
                    : {
                        advance_paid: '0',
                        date_of_payment: 'NA'
                    })
            }));
        }
    }, [data]);


    const fetchData = async (url, params = {}, setStateFunction) => {
        try {
            const response = await axios.get(url, { params });  // Pass params to axios.get
            let data = response.data;
            if (url.includes('/trademgt/trades')) {
                data = [...data].sort((a, b) => b.id - a.id);
            }
            setStateFunction(data);
        } catch (error) {
            console.error(`Error fetching data from ${url}:`, error);
        }
    };

    // Combined useEffect for all API calls
    useEffect(() => {
        fetchData('/trademgt/trades', { 
            approved: true, 
            reviewed: true,
            exclude_prepayment: true,
            exclude_cancelled: true,
            current_prepayment_id: mode === 'update' ? id : undefined
        }, setTrnOptions);  // Example with params
    }, [mode, id]);

    const handleChange = async (e, section, index) => {
        const { name, value, files } = e.target;

        if (section) {
            const updatedSection = formData[section].map((item, i) =>
                i === index ? { ...item, [name]: files ? files[0] : value } : item
            );
            setFormData({ ...formData, [section]: updatedSection });
        } else {
            let updatedFormData = { ...formData, [name]: value };

            // Check for lc_number being 'na' or 'NA'
            // if (name === "lc_number" && value.toLowerCase() === "na") {
            //     updatedFormData = {
            //         ...updatedFormData,
            //         lc_opening_bank: "NA",
            //         lc_expiry_date: "NA",
            //         latest_shipment_date_in_lc: "NA",
            //     };
            // }
            if (name === "lc_number" && value.toLowerCase() === "na") {
                updatedFormData = {
                    ...updatedFormData,
                    lc_opening_bank: "NA",
                    lc_expiry_date: "NA",
                    latest_shipment_date_in_lc: "NA",
                    lcCopies: [{ name: '', lc_copy: null }],
                    lcAmmendments: [{ name: '', lc_ammendment: null }],
                };
            } else if (name === "lc_number" && value.toLowerCase() != "na") {
                updatedFormData = {
                    ...updatedFormData,
                    advance_received: 0,
                    advance_paid: 0,
                    date_of_receipt: 'NA',
                    date_of_payment: 'NA',
                    advanceTTCopies: [{ name: '', advance_tt_copy: null }],
                };
            }

            // Mutually exclusive logic for advance_received and advance_paid
            if (name === "advance_received" && parseFloat(value) == 0) {
                updatedFormData = {
                    ...updatedFormData,
                    date_of_receipt: 'NA'
                };
            } else if (name === "advance_paid" && parseFloat(value) == 0) {
                updatedFormData = {
                    ...updatedFormData,
                    date_of_payment: 'NA'
                };
            }

            setFormData(updatedFormData);
        }

        // Handle TRN-specific logic
        if (name === "trn") {
            try {
                const response = await axios.get(`/trademgt/prepay/${value}`);
                response.data.presp?.approved ? setData(response.data) : alert("Pre Sale/Purchase not found or not approved!");
            } catch (error) {
                console.error("Error fetching TRN data:", error);
            }
        }
    };

    const handleUsersChange = (users) => {
        setFormData(prev => ({ ...prev, notifiedUsers: users }));
    };


    const handleAddRow = (section) => {
        const newRow = { name: '', [section === 'lcCopies' ? 'lc_copy' : section === 'lcAmmendments' ? 'lc_ammendment' : 'advance_tt_copy']: null };
        setFormData({ ...formData, [section]: [...formData[section], newRow] });
    };

    const handleRemoveRow = (section, index) => {
        const updatedSection = formData[section].filter((_, i) => i !== index);
        setFormData({ ...formData, [section]: updatedSection });
    };

    const handleDateChange = (date) => {
        const day = String(date.getDate()).padStart(2, "0"); // Ensure 2 digits
        const month = String(date.getMonth() + 1).padStart(2, "0"); // Ensure 2 digits
        const year = date.getFullYear();

        const formattedDate = `${day}/${month}/${year}`;
        setFormData((prev) => ({ ...prev, lc_expiry_date: formattedDate }));
    };

    const debouncedSubmit = useCallback(
        debounce((formDataToSend, config) => {
            if (mode === 'add') {
                axios.post('/trademgt/pre-payments/', formDataToSend, config)
                    .then(response => {
                        console.log('Prepayment added successfully!', response.data);
                        navigate(`/pre-payment`);
                    })
                    .catch(error => {
                        console.error('There was an error adding the prepayment!', error);
                    });
            } else if (mode === 'update') {
                axios.put(`/trademgt/pre-payments/${id}/`, formDataToSend, config)
                    .then(response => {
                        console.log('Prepayment updated successfully!', response.data);
                        navigate(`/pre-payment`);
                    })
                    .catch(error => {
                        console.error('There was an error updating the prepayment!', error);
                    });
            }
        }, 3000, { leading: true, trailing: false }), // 1 second delay, only execute first call
        [mode, id, navigate]
    );

    const handleSubmit = (e) => {
        e.preventDefault();

        let errors = {};

        // Define fields to skip validation for
        const skipValidation = [];

        // Check each regular field for empty value (except files and those in skipValidation)
        for (const [key, value] of Object.entries(formData)) {
            if (!skipValidation.includes(key) && value === '' && key !== 'notifiedUsers') {
                errors[key] = `${capitalizeKey(key)} cannot be empty!`;
            }
        }

        if (formData.lc_number.toLocaleLowerCase() !== 'na') {

            if (formData.lcCopies.length === 0) {
                alert('LC Copies cannot be empty!');
                return; // Stop form submission
            } else {
                formData.lcCopies.forEach((item, index) => {
                    for (const [key, value] of Object.entries(item)) {
                        if (!skipValidation.includes(key) && (value === '' || value === null)) {
                            errors[`lcCopies[${index}].${key}`] = `${capitalizeKey(key)} cannot be empty!`;
                        }
                    }
                });
            }

            // if (formData.lcAmmendments.length === 0) {
            //     alert('LC Amendments cannot be empty!');
            //     return;
            // } else {
            //     formData.lcAmmendments.forEach((item, index) => {
            //         for (const [key, value] of Object.entries(item)) {
            //             if (!skipValidation.includes(key) && (value === '' || value === null)) {
            //                 errors[`lcAmmendments[${index}].${key}`] = `${capitalizeKey(key)} cannot be empty!`;
            //             }
            //         }
            //     });
            // }
        }
        if (formData.advance_paid != 0 || formData.advance_received != 0) {
            if (formData.advanceTTCopies.length === 0) {
                alert('Advance TT Copies cannot be empty!');
                return;
            } else {
                formData.advanceTTCopies.forEach((item, index) => {
                    for (const [key, value] of Object.entries(item)) {
                        if (!skipValidation.includes(key) && (value === '' || value === null)) {
                            errors[`advanceTTCopies[${index}].${key}`] = `${capitalizeKey(key)} cannot be empty!`;
                        }
                    }
                });
            }
        }

        // Validate notifiedUsers
        if (!formData.notifiedUsers || formData.notifiedUsers.length === 0) {
            errors.notifiedUsers = 'At least one notification recipient must be selected!';
        }
        setValidationErrors(errors);

        if (Object.keys(errors).length > 0) {
            console.log(errors)
            return; // Don't proceed if there are validation errors
        } else {
            setValidationErrors({});
        }

        const formDataToSend = new FormData();

        for (const [key, value] of Object.entries(formData)) {
            if (Array.isArray(value)) {
                if (key === 'notifiedUsers') {
                    value.forEach(item => {
                        formDataToSend.append(`${key}[]`, item);
                    });
                } else {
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

        debouncedSubmit(formDataToSend, config);
    };

    const tradeData = data
        ? [
            { label: 'Date', text: data.presp.date || '' },
            { label: 'Trade Type', text: data.trade_type || '' },
            { label: 'Payment Term', text: data.presp.trade.paymentTerm.name || '' },
            { label: 'Buyer/Seller Name', text: data.presp.trade.customer.name || '' },
            { label: 'Value of Contract', text: data.presp?.trade?.contract_value != null && data.presp?.trade?.contract_value !== '' && !isNaN(Number(data.presp.trade.contract_value)) ? Number(data.presp.trade.contract_value).toFixed(2) : (data.presp?.trade?.contract_value || '') },
            { label: 'Advance to Pay', text: advanceToPay(data) || '0.00' },
            { label: 'Advance to Receive', text: advanceToReceive(data) || '0.00' },
            { label: 'Advance/LC Due Date', text: data.presp.trade.paymentTerm.advance_within == 'NA' ? 'NA' : addDaysToDate(data.presp.doc_issuance_date, data.presp.trade.paymentTerm.advance_within) },
            { label: 'Trader Name', text: data.trader_name || '' },
            { label: 'Insurance Policy Number', text: data.insurance_policy_number || '' },

            // { label: 'Remarks', text: data.remarks || '' },
        ]
        : [];

    return (
        <form onSubmit={handleSubmit} className="space-y-4 w-full">
            <h2 className="text-2xl mb-2 text-center">Prepayment Document</h2>
            {data && (

                <div className="grid grid-cols-4 gap-1 p-2">
                    {tradeData.map((item, index) => (
                        <div key={index} className="p-2 border rounded shadow-sm">
                            <div className="font-semibold">{item.label}</div>
                            <div>{item.text}</div>
                        </div>
                    ))}
                </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4">
                <div>
                    <label htmlFor="trn" className="block text-sm font-medium text-gray-700">TRN</label>
                    <Select
                        options={trnOptions.map(option => ({ value: option.id, label: option.trn }))}
                        value={formData.trn ? { value: formData.trn, label: trnOptions.find(opt => opt.id == formData.trn)?.trn || '' } : null}
                        onChange={(selectedOption) => handleChange({ target: { name: 'trn', value: selectedOption ? selectedOption.value : '' } })}
                        placeholder="Select TRN"
                        isSearchable
                        isClearable
                        className="w-full col-span-1"
                    />
                    {validationErrors.trn && <p className="text-red-500">{validationErrors.trn}</p>}
                </div>


                <div>
                    <label htmlFor="lc_number" className="block text-sm font-medium text-gray-700">LC Number / LC Date</label>
                    <input
                        id="lc_number"
                        name="lc_number"
                        type="text"
                        value={formData.lc_number}
                        onChange={handleChange}
                        className="border border-gray-300 p-2 rounded w-full col-span-1"
                    />
                    {validationErrors.lc_number && <p className="text-red-500">{validationErrors.lc_number}</p>}
                </div>

                <div>
                    <label htmlFor="lc_opening_bank" className="block text-sm font-medium text-gray-700">LC Opening Bank</label>
                    <input
                        id="lc_opening_bank"
                        name="lc_opening_bank"
                        type="text"
                        value={formData.lc_opening_bank}
                        onChange={handleChange}
                        className="border border-gray-300 p-2 rounded w-full col-span-1"
                        disabled={formData.lc_number.toLowerCase() === "na"}
                    />
                    {validationErrors.lc_opening_bank && <p className="text-red-500">{validationErrors.lc_opening_bank}</p>}
                </div>
                <div>
                    <label htmlFor="advance_received" className="block text-sm font-medium text-gray-700">Advance Received</label>
                    <input
                        id="advance_received"
                        name="advance_received"
                        type="number"
                        step="0.01"
                        value={formData.advance_received}
                        onChange={handleChange}
                        className="border border-gray-300 p-2 rounded w-full col-span-1"
                        readOnly={data?.trade_type === 'Purchase' || formData.lc_number.toLowerCase() != "na"}

                    />
                    {validationErrors.advance_received && <p className="text-red-500">{validationErrors.advance_received}</p>}
                </div>
                {/* <div>
                    <label htmlFor="date_of_receipt" className="block text-sm font-medium text-gray-700">Date of Receipt</label>
                    <input
                        id="date_of_receipt"
                        name="date_of_receipt"
                        type="text"
                        value={formData.date_of_receipt}
                        onChange={handleChange}
                        className="border border-gray-300 p-2 rounded w-full col-span-1"
                        readOnly={data?.trade_type === 'Purchase' || formData.lc_number.toLowerCase() != "na"}
                    />
                    {validationErrors.date_of_receipt && <p className="text-red-500">{validationErrors.date_of_receipt}</p>}
                </div> */}
                <DateInputWithIcon
                    formData={formData}
                    handleChange={handleChange}
                    validationErrors={validationErrors}
                    fieldName="date_of_receipt"
                    label="Date of Receipt"
                    block={data?.trade_type === 'Purchase' || formData.lc_number.toLowerCase() != "na"}
                />
                <div>
                    <label htmlFor="advance_paid" className="block text-sm font-medium text-gray-700">Advance Paid</label>
                    <input
                        id="advance_paid"
                        name="advance_paid"
                        type="number"
                        step="0.01"
                        value={formData.advance_paid}
                        onChange={handleChange}
                        className="border border-gray-300 p-2 rounded w-full col-span-1"
                        readOnly={data?.trade_type === 'Sales' || formData.lc_number.toLowerCase() != "na"}
                    />
                    {validationErrors.advance_paid && <p className="text-red-500">{validationErrors.advance_paid}</p>}
                </div>
                {/* <div>
                    <label htmlFor="date_of_payment" className="block text-sm font-medium text-gray-700">Date of Payment</label>
                    <input
                        id="date_of_payment"
                        name="date_of_payment"
                        type="text"
                        value={formData.date_of_payment}
                        onChange={handleChange}
                        className="border border-gray-300 p-2 rounded w-full col-span-1"
                        readOnly={data?.trade_type === 'Sales' || formData.lc_number.toLowerCase() != "na"}
                    />
                    {validationErrors.date_of_payment && <p className="text-red-500">{validationErrors.date_of_payment}</p>}
                </div> */}
                <DateInputWithIcon
                    formData={formData}
                    handleChange={handleChange}
                    validationErrors={validationErrors}
                    fieldName="date_of_payment"
                    label="Date of Payment"
                    block={data?.trade_type === 'Sales' || formData.lc_number.toLowerCase() != "na"}
                />
                {/* <div>
                    <label htmlFor="lc_expiry_date" className="block text-sm font-medium text-gray-700">LC Expiry Date</label>
                    <input
                        id="lc_expiry_date"
                        name="lc_expiry_date"
                        type="text"
                        value={formData.lc_expiry_date}
                        onChange={handleChange}
                        className="border border-gray-300 p-2 rounded w-full col-span-1"
                        disabled={formData.lc_number.toLowerCase() === "na"}
                    />
                     {validationErrors.lc_expiry_date && <p className="text-red-500">{validationErrors.lc_expiry_date}</p>}
                </div> */}
                <DateInputWithIcon
                    formData={formData}
                    handleChange={handleChange}
                    validationErrors={validationErrors}
                    fieldName="lc_expiry_date"
                    label="LC Expiry Date"
                    block={formData.lc_number.toLowerCase() === "na"}
                />

                {/* <div>
                    <label htmlFor="latest_shipment_date_in_lc" className="block text-sm font-medium text-gray-700">Latest Shipment Date in LC</label>
                    <input
                        id="latest_shipment_date_in_lc"
                        name="latest_shipment_date_in_lc"
                        type="text"
                        value={formData.latest_shipment_date_in_lc}
                        onChange={handleChange}
                        className="border border-gray-300 p-2 rounded w-full col-span-1"
                        disabled={formData.lc_number.toLowerCase() === "na"}
                    />
                     {validationErrors.latest_shipment_date_in_lc && <p className="text-red-500">{validationErrors.latest_shipment_date_in_lc}</p>}
                </div> */}
                <DateInputWithIcon
                    formData={formData}
                    handleChange={handleChange}
                    validationErrors={validationErrors}
                    fieldName="latest_shipment_date_in_lc"
                    label="Latest Shipment Date in LC"
                    block={formData.lc_number.toLowerCase() === "na"}
                />
                {/* Remarks field spanning across all columns */}
                <div className="md:col-span-3">
                    <label htmlFor="remarks" className="block text-sm font-medium text-gray-700">Remarks</label>
                    <input
                        id="remarks"
                        name="remarks"
                        type="text"
                        value={formData.remarks}
                        onChange={handleChange}
                        className="border border-gray-300 p-2 rounded w-full col-span-1"
                    />
                    {validationErrors.remarks && <p className="text-red-500">{validationErrors.remarks}</p>}
                </div>
            </div>

            {/* Horizontal Separator */}
            <hr className="my-6 border-t-2 border-gray-300" />
            {/* LcCopy Section */}
            {formData.lc_number.toLowerCase() != "na" && (
                <div className="space-y-4 p-4">
                    <h3 className="text-lg font-medium text-gray-900">LC Copies</h3>
                    {formData.lcCopies.map((lcCopy, index) => (
                        <div key={index} className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                            <div>
                                <label htmlFor={`lc_copy_name_${index}`} className="block text-sm font-medium text-gray-700">Name</label>
                                <input
                                    id={`lc_copy_name_${index}`}
                                    name="name"
                                    type="text"
                                    value={lcCopy.name}
                                    onChange={(e) => handleChange(e, 'lcCopies', index)}
                                    className="border border-gray-300 p-2 rounded w-full col-span-1"
                                    disabled={formData.lc_number.toLowerCase() === "na"}
                                />
                                {validationErrors[`lcCopies[${index}].name`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`lcCopies[${index}].name`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor={`lc_copy_${index}`} className="block text-sm font-medium text-gray-700">LC Copy</label>
                                <input
                                    id={`lc_copy_${index}`}
                                    name="lc_copy"
                                    type="file"
                                    onChange={(e) => handleChange(e, 'lcCopies', index)}
                                    className="border border-gray-300 p-2 rounded w-full col-span-1"
                                    disabled={formData.lc_number.toLowerCase() === "na"}
                                />
                                {validationErrors[`lcCopies[${index}].lc_copy`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`lcCopies[${index}].lc_copy`]}
                                    </p>
                                )}
                            </div>
                            <div className="flex items-end">
                                <button type="button" onClick={() => handleRemoveRow('lcCopies', index)} className="inline-flex items-center px-3 py-2 border border-transparent text-sm leading-4 font-medium rounded-md shadow-sm text-white bg-red-600 hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500">
                                    Remove
                                </button>
                            </div>
                        </div>
                    ))}
                    <div className="text-right">
                        <button type="button" onClick={() => handleAddRow('lcCopies')} className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500">
                            Add LC Copy
                        </button>
                    </div>

                </div>
            )}



            {/* LcAmmendment Section */}
            {formData.lc_number.toLowerCase() != "na" && (
                <div className="space-y-4 p-4">
                    <h3 className="text-lg font-medium text-gray-900">LC Ammendments</h3>
                    {formData.lcAmmendments.map((lcAmmendment, index) => (
                        <div key={index} className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                            <div>
                                <label htmlFor={`lc_ammendment_name_${index}`} className="block text-sm font-medium text-gray-700">Name</label>
                                <input
                                    id={`lc_ammendment_name_${index}`}
                                    name="name"
                                    type="text"
                                    value={lcAmmendment.name}
                                    onChange={(e) => handleChange(e, 'lcAmmendments', index)}
                                    className="border border-gray-300 p-2 rounded w-full col-span-1"
                                    disabled={formData.lc_number.toLowerCase() === "na"}
                                />
                                {validationErrors[`lcAmmendments[${index}].name`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`lcAmmendments[${index}].name`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor={`lc_ammendment_${index}`} className="block text-sm font-medium text-gray-700">LC Ammendment</label>
                                <input
                                    id={`lc_ammendment_${index}`}
                                    name="lc_ammendment"
                                    type="file"
                                    onChange={(e) => handleChange(e, 'lcAmmendments', index)}
                                    className="border border-gray-300 p-2 rounded w-full col-span-1"
                                    disabled={formData.lc_number.toLowerCase() === "na"}
                                />
                                {validationErrors[`lcAmmendments[${index}].lc_ammendment`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`lcAmmendments[${index}].lc_ammendment`]}
                                    </p>
                                )}
                            </div>
                            <div className="flex items-end">
                                <button type="button" onClick={() => handleRemoveRow('lcAmmendments', index)} className="inline-flex items-center px-3 py-2 border border-transparent text-sm leading-4 font-medium rounded-md shadow-sm text-white bg-red-600 hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500">
                                    Remove
                                </button>
                            </div>
                        </div>
                    ))}
                    <div className="text-right">
                        <button type="button" onClick={() => handleAddRow('lcAmmendments')} className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500">
                            Add LC Ammendment
                        </button>
                    </div>

                </div>
            )}
            {/* AdvanceTTCopy Section */}
            {(formData.lc_number.toLowerCase() === "na" || formData.lc_number === '') && (
                <div className="space-y-4 p-4">
                    <h3 className="text-lg font-medium text-gray-900">Advance TT Copies</h3>
                    {formData.advanceTTCopies.map((advanceTTCopy, index) => (
                        <div key={index} className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                            <div>
                                <label htmlFor={`advance_tt_copy_name_${index}`} className="block text-sm font-medium text-gray-700">Name</label>
                                <input
                                    id={`advance_tt_copy_name_${index}`}
                                    name="name"
                                    type="text"
                                    value={advanceTTCopy.name}
                                    onChange={(e) => handleChange(e, 'advanceTTCopies', index)}
                                    className="border border-gray-300 p-2 rounded w-full col-span-1"
                                    disabled={formData.lc_number.toLowerCase() !== "na"}
                                />
                                {validationErrors[`advanceTTCopies[${index}].name`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`advanceTTCopies[${index}].name`]}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor={`advance_tt_copy_${index}`} className="block text-sm font-medium text-gray-700">Advance TT Copy</label>
                                <input
                                    id={`advance_tt_copy_${index}`}
                                    name="advance_tt_copy"
                                    type="file"
                                    onChange={(e) => handleChange(e, 'advanceTTCopies', index)}
                                    className="border border-gray-300 p-2 rounded w-full col-span-1"
                                    disabled={formData.lc_number.toLowerCase() !== "na"}
                                />
                                {validationErrors[`advanceTTCopies[${index}].advance_tt_copy`] && (
                                    <p className="text-red-500">
                                        {validationErrors[`advanceTTCopies[${index}].advance_tt_copy`]}
                                    </p>
                                )}
                            </div>
                            <div className="flex items-end">
                                <button type="button" onClick={() => handleRemoveRow('advanceTTCopies', index)} className="inline-flex items-center px-3 py-2 border border-transparent text-sm leading-4 font-medium rounded-md shadow-sm text-white bg-red-600 hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500">
                                    Remove
                                </button>
                            </div>
                        </div>
                    ))}
                    <div className="text-right">
                        <button type="button" onClick={() => handleAddRow('advanceTTCopies')} className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500">
                            Add Advance TT Copy
                        </button>
                    </div>

                </div>
            )}

            {/* Notify Users Section */}
            <div className="mt-0 p-4">
                <h3 className="text-lg font-medium text-gray-900 mb-2">Notify Users</h3>
                <MultiUserSelector
                    selectedUsers={formData.notifiedUsers}
                    onChange={handleUsersChange}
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
            </div>

            <div className="grid grid-cols-3 gap-4 mb-4">
                <button
                    type="submit"
                    className="bg-blue-500 text-white p-2 rounded col-span-3"
                >
                    {mode === 'add' ? 'Add PrePayment' : 'Update PrePayment'}
                </button>
            </div>
        </form>
    );
};

export default PrePaymentForm;
