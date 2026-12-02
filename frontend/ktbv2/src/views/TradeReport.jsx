import React, { useState, useEffect, useRef } from 'react';
import Select from 'react-select';
import { useAuth } from '../context/AuthContext';
import axios from '../axiosConfig';
import { BASE_URL } from '../utils';
import { format2Dec, format4Dec } from '../dateUtils';
import ReactToPrint from 'react-to-print';
import { FaFileExcel, FaPrint, FaSearch } from 'react-icons/fa';

const TradeReport = () => {
    const { user } = useAuth();
    const [formData, setFormData] = useState({ trn: '' });
    const [trnOptions, setTrnOptions] = useState([]);
    const [reportData, setReportData] = useState(null);
    const [isExporting, setIsExporting] = useState(false);
    const [selectedTrnLabel, setSelectedTrnLabel] = useState('');
    const componentRef = useRef();

    const BACKEND_URL = BASE_URL || "http://localhost:8000";

    const fetchData = async (url, params = {}, setStateFunction) => {
        try {
            const response = await axios.get(url, { params });
            setStateFunction(response.data);
        } catch (error) {
            console.error(`Error fetching data from ${url}:`, error);
        }
    };

    useEffect(() => {
        fetchData('/trademgt/trades', {}, setTrnOptions);
    }, []);

    const handleChange = (e) => {
        const { name, value } = e.target;
        setFormData(prevState => ({
            ...prevState,
            [name]: value,
        }));
    };

    const handleSubmit = (e) => {
        e.preventDefault();
        if (!formData.trn) return;

        const selected = trnOptions.find(opt => String(opt.id) === String(formData.trn));
        if (selected) {
            setSelectedTrnLabel(selected.trn);
        }

        axios.get('/trademgt/trade-report/', {
            params: formData,
        })
        .then(response => {
            setReportData(response.data);
        })
        .catch(error => {
            console.error('There was an error fetching the trade report!', error);
        });
    };

    const handleExportExcel = async () => {
        const trnId = formData.trn || reportData?.trade?.id;
        if (!trnId) return;

        try {
            setIsExporting(true);
            const response = await axios.get(`/excel/export/trade-report/?trn=${trnId}`, {
                responseType: 'blob',
            });
            const trnName = selectedTrnLabel || reportData?.trade?.trn || 'Report';
            const cleanTrn = String(trnName).replace(/[/\\?%*:|"<>]/g, '_');
            const fileName = `Trade_Report_${cleanTrn}.xlsx`;

            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', fileName);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch (error) {
            console.error('Error exporting trade report:', error);
            alert('Failed to export trade report to Excel.');
        } finally {
            setIsExporting(false);
        }
    };

    return (
        <div className='h-full overflow-y-scroll p-4'>
            <form onSubmit={handleSubmit} className="bg-white p-4 rounded-xl shadow-sm border border-gray-200 mb-6">
                <h2 className="text-xl font-bold text-gray-800 text-center mb-4">Trade Report</h2>
                <div className="flex flex-col sm:flex-row items-center gap-3">
                    <div className="flex-grow w-full">
                        <Select
                            id="trn"
                            name="trn"
                            options={trnOptions.map(option => ({ value: option.id, label: option.trn }))}
                            value={
                                formData.trn
                                    ? { value: formData.trn, label: trnOptions.find(opt => String(opt.id) === String(formData.trn))?.trn || '' }
                                    : null
                            }
                            onChange={(selectedOption) =>
                                handleChange({ target: { name: 'trn', value: selectedOption ? selectedOption.value : '' } })
                            }
                            placeholder="Select TRN to view report..."
                            isSearchable
                            isClearable
                            className="w-full text-sm"
                        />
                    </div>
                    <button
                        type="submit"
                        className="flex items-center justify-center space-x-2 bg-blue-600 hover:bg-blue-700 text-white font-medium px-6 py-2 rounded-lg shadow-sm transition-colors text-sm w-full sm:w-auto"
                    >
                        <FaSearch size={14} />
                        <span>Search</span>
                    </button>
                </div>
            </form>

            {/* Action Bar when Report is loaded */}
            {reportData && reportData.trade && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-xl shadow-sm border border-gray-200 mb-6">
                    <div>
                        <h3 className="text-base font-bold text-gray-800">
                            TRN: <span className="text-blue-600 font-mono">{reportData.trade.trn}</span>
                        </h3>
                        <p className="text-xs text-gray-500 mt-0.5">
                            Company: <span className="font-medium text-gray-700">{reportData.trade.companyName?.name || reportData.trade.company || '-'}</span> | Type: <span className="font-medium text-gray-700">{reportData.trade.trade_type || '-'}</span>
                        </p>
                    </div>
                    <div className="flex items-center space-x-3">
                        <button
                            type="button"
                            onClick={handleExportExcel}
                            disabled={isExporting}
                            className="flex items-center space-x-2 bg-emerald-600 hover:bg-emerald-700 text-white font-medium px-4 py-2 rounded-lg shadow-sm transition-colors text-sm disabled:opacity-50"
                        >
                            <FaFileExcel size={16} />
                            <span>{isExporting ? 'Exporting...' : 'Download Excel'}</span>
                        </button>

                        <ReactToPrint
                            documentTitle={`Trade_Report_${reportData.trade.trn || 'KTB'}`}
                            trigger={() => (
                                <button
                                    type="button"
                                    className="flex items-center space-x-2 bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2 rounded-lg shadow-sm transition-colors text-sm"
                                >
                                    <FaPrint size={16} />
                                    <span>Print / PDF</span>
                                </button>
                            )}
                            content={() => componentRef.current}
                        />
                    </div>
                </div>
            )}

            {/* Report Content */}
            <div ref={componentRef} className="space-y-6 w-full">
                {reportData && reportData.trade ? (
                    <>
                        <p className="text-lg font-bold text-gray-800 mb-2 border-b pb-1">Trade Overview</p>
                        <table className="min-w-full bg-white border border-gray-200 shadow-sm rounded-lg overflow-hidden">
                                <thead className="bg-gray-100">
                                    <tr>
                                        <th className="px-4 py-2 border-b text-left text-sm font-semibold text-gray-700">Field Name</th>
                                        <th className="px-4 py-2 border-b text-left text-sm font-semibold text-gray-700">Value</th>
                                    </tr>
                                </thead>
                            <tbody>
                                <tr>
                                    <td className="px-4 py-2 border-b">Company</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.companyName?.name || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Trade Type</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.trade_type || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Trade Category</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.trade_category || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Trade Reference Number (TRN)</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.trn || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Date (TRD)</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.trd || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Trade Reference Date</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.approval_date || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Country of Origin</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.country_of_origin || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Customer Company Name</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.customer?.name || reportData?.trade?.customer_company_name || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Address</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.address || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Currency Selection</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.currency?.name || reportData?.trade?.currency_selection || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Exchange Rate</td>
                                    <td className="px-4 py-2 border-b">{format4Dec(reportData?.trade?.exchange_rate)}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Trader Name</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.trader_name || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Insurance Policy Number</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.insurance_policy_number || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Commission Agent</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.commission_agent || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Commission Value</td>
                                    <td className="px-4 py-2 border-b">{format2Dec(reportData?.trade?.commission_value)}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Value of Contract</td>
                                    <td className="px-4 py-2 border-b">{format2Dec(reportData?.trade?.contract_value)}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Payment Term</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.paymentTerm?.name || reportData?.trade?.payment_term || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Advance Value to Receive/Pay</td>
                                    <td className="px-4 py-2 border-b">{format2Dec(reportData?.trade?.advance_value_to_receive)}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Logistic Provider</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.logistic_provider || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Estimated Logistic Cost</td>
                                    <td className="px-4 py-2 border-b">{format2Dec(reportData?.trade?.estimated_logistic_cost)}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Logistic Cost Tolerance (%)</td>
                                    <td className="px-4 py-2 border-b">{format2Dec(reportData?.trade?.logistic_cost_tolerence)}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Bank Name & Address</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.bank ? `${reportData.trade.bank.name || ''}${reportData.trade.bank.address ? ', ' + reportData.trade.bank.address : ''}` : (reportData?.trade?.bank_name_address || 'N/A')}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Account Number</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.account_number || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">SWIFT Code</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.swift_code || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Incoterm</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.incoterm || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Port of Loading (POL)</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.pol || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Port of Discharge (POD)</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.pod || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Estimated Departure Date (ETD)</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.etd || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Estimated Arrival Date (ETA)</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.eta || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Shipper in BL</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.shipper_in_bl || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Consignee in BL</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.consignee_in_bl || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Notify Party in BL</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.notify_party_in_bl || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">BL Fee</td>
                                    <td className="px-4 py-2 border-b">{format2Dec(reportData?.trade?.bl_fee)}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">BL Fee Remarks</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.bl_fee_remarks || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Remarks</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.remarks || 'N/A'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Reviewed</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.reviewed ? `Yes${reportData?.trade?.reviewed_by ? ` (by ${reportData.trade.reviewed_by})` : ''}` : 'No'}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Approved</td>
                                    <td className="px-4 py-2 border-b">{reportData?.trade?.approved ? `Yes${reportData?.trade?.approved_by ? ` (by ${reportData.trade.approved_by})` : ''}` : 'No'}</td>
                                </tr>
                                {reportData?.trade?.trade_extra_costs?.length > 0 && (
                                    <tr>
                                        <td className="px-4 py-2 border-b font-medium">Trade Extra Costs</td>
                                        <td className="px-4 py-2 border-b">
                                            {reportData.trade.trade_extra_costs.map((ec, idx) => (
                                                <div key={idx} className="text-sm">
                                                    <span>Cost: {format2Dec(ec.extra_cost)}</span>
                                                    {ec.remarks && <span className="ml-2 text-gray-600">({ec.remarks})</span>}
                                                </div>
                                            ))}
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                        <table className="min-w-full bg-white border border-gray-200 shadow-md rounded-lg">
                            <thead className="bg-gray-100">
                                <tr>
                                    <th className="px-4 py-2 border-b text-left">Product Code</th>
                                    <th className="px-4 py-2 border-b text-left">Product Name</th>
                                    <th className="px-4 py-2 border-b text-left">Product Name in BL</th>
                                    <th className="px-4 py-2 border-b text-left">LOI</th>
                                    <th className="px-4 py-2 border-b text-left">Specs</th>
                                    <th className="px-4 py-2 border-b text-left">HS Code</th>
                                    <th className="px-4 py-2 border-b text-left">Markings</th>
                                    <th className="px-4 py-2 border-b text-left">Total Contract Qty</th>
                                    <th className="px-4 py-2 border-b text-left">Contract Qty Unit</th>
                                    <th className="px-4 py-2 border-b text-left">Trade Qty</th>
                                    <th className="px-4 py-2 border-b text-left">Rate in USD</th>
                                    <th className="px-4 py-2 border-b text-left">Commission Rate</th>
                                    <th className="px-4 py-2 border-b text-left">Container Shipment Size</th>
                                    <th className="px-4 py-2 border-b text-left">Logistic Cost</th>
                                    <th className="px-4 py-2 border-b text-left">Logistic Remark</th>
                                </tr>
                            </thead>
                            <tbody>
                                {reportData?.trade?.trade_products?.length > 0 ? (
                                    reportData.trade.trade_products.map((product, index) => (
                                        <tr key={index}>
                                            <td className="px-4 py-2 border-b">{product.product_code || 'N/A'}</td>
                                            <td className="px-4 py-2 border-b">{product.productName?.name || product.productName || 'N/A'}</td>
                                            <td className="px-4 py-2 border-b">{product.product_name_for_client || 'N/A'}</td>
                                            <td className="px-4 py-2 border-b">{product.loi ? <p className='text-sm'><a className="text-blue-800 border px-2 hover:underline" href={product.loi?.startsWith('http') ? product.loi : `${BACKEND_URL}${product.loi?.startsWith('/') ? '' : '/'}${product.loi}`} target="_blank"
                                                rel="noopener noreferrer">LOI</a></p> : 'N/A'}</td>
                                            <td className="px-4 py-2 border-b">{product.specs ? <p className='text-sm'><a className="text-blue-800 border px-2 hover:underline" href={product.specs?.startsWith('http') ? product.specs : `${BACKEND_URL}${product.specs?.startsWith('/') ? '' : '/'}${product.specs}`} target="_blank"
                                                rel="noopener noreferrer">Specs</a></p> : 'N/A'}</td>
                                            <td className="px-4 py-2 border-b">{product.hs_code || 'N/A'}</td>
                                            <td className="px-4 py-2 border-b">{product.markings_in_packaging || 'N/A'}</td>
                                            <td className="px-4 py-2 border-b">{format4Dec(product.total_contract_qty)}</td>
                                            <td className="px-4 py-2 border-b">{product.total_contract_qty_unit || 'N/A'}</td>
                                            <td className="px-4 py-2 border-b">{format4Dec(product.trade_qty)}</td>
                                            <td className="px-4 py-2 border-b">{format4Dec(product.rate_in_usd)}</td>
                                            <td className="px-4 py-2 border-b">{format4Dec(product.commission_rate)}</td>
                                            <td className="px-4 py-2 border-b">{product.shipmentSize?.name || product.shipmentSize || 'N/A'}</td>
                                            <td className="px-4 py-2 border-b">{format2Dec(product.logistic)}</td>
                                            <td className="px-4 py-2 border-b">{product.logistic_remark || 'N/A'}</td>
                                        </tr>
                                    ))
                                ) : (
                                    <tr>
                                        <td className="px-4 py-2 border-b text-center" colSpan={15}>
                                            No trade products available.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>

                        <p>Pre Sales / Purchase</p>
                        {reportData && reportData.presp ? (
                            <>
                            <div>

                                <table className="min-w-full bg-white border border-gray-200 shadow-md rounded-lg">
                                    <thead className="bg-gray-100">
                                        <tr>
                                            <th className="px-4 py-2 border-b text-left">Field Name</th>
                                            <th className="px-4 py-2 border-b text-left">Value</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        <tr>
                                            <td className="px-4 py-2 border-b">PO / PI ISSUANCE DATE</td>
                                            <td className="px-4 py-2 border-b">{reportData?.presp?.doc_issuance_date || 'N/A'}</td>
                                        </tr>
                                        <tr>
                                            <td className="px-4 py-2 border-b">Advance/LC due date</td>
                                            <td className="px-4 py-2 border-b">{reportData?.presp?.doc_issuance_date || 'N/A'}</td>
                                        </tr>

                                    </tbody>
                                </table>
                                </div>
                                <div className='p-2'>
                                    <p className='my-2 underline'>Documents Required</p>
                                    {reportData.presp &&
                                        reportData.presp.documentRequired.map((item, index) =>
                                            item.name !== '' ? (
                                                <div key={index}>
                                                    <p className="text-sm">
                                                       {item.doc.name}
                                                    </p>
                                                </div>
                                            ) : null
                                        )}
                                     <p className='my-2 underline'>Acknowledged PI</p>
                                     {reportData.presp.acknowledgedPI &&
                                         reportData.presp.acknowledgedPI.map((item, index) => (
                                             <div key={index}>
                                                 <p className="text-sm">
                                                     {index + 1}.{' '}
                                                     {item.ackn_pi ? (
                                                         <a
                                                             className="text-blue-800 border px-2 hover:underline"
                                                             href={item.ackn_pi.startsWith('http') ? item.ackn_pi : `${BACKEND_URL}${item.ackn_pi.startsWith('/') ? '' : '/'}${item.ackn_pi}`}
                                                             target="_blank"
                                                             rel="noopener noreferrer"
                                                         >
                                                             {item.ackn_pi_name || 'View File'}
                                                         </a>
                                                     ) : (
                                                         <span>{item.ackn_pi_name || 'PI File'} (No file attached)</span>
                                                     )}
                                                 </p>
                                             </div>
                                         ))}
                                     <p className='my-2 underline'>Acknowledged PO</p>
                                     {reportData.presp.acknowledgedPO &&
                                         reportData.presp.acknowledgedPO.map((item, index) => (
                                             <div key={index}>
                                                 <p className="text-sm">
                                                     {index + 1}.{' '}
                                                     {item.ackn_po ? (
                                                         <a
                                                             className="text-blue-800 border px-2 hover:underline"
                                                             href={item.ackn_po.startsWith('http') ? item.ackn_po : `${BACKEND_URL}${item.ackn_po.startsWith('/') ? '' : '/'}${item.ackn_po}`}
                                                             target="_blank"
                                                             rel="noopener noreferrer"
                                                         >
                                                             {item.ackn_po_name || 'View File'}
                                                         </a>
                                                     ) : (
                                                         <span>{item.ackn_po_name || 'PO File'} (No file attached)</span>
                                                     )}
                                                 </p>
                                             </div>
                                         ))}
                                </div>
                            </>
                        ) : (

                            <p>No Pre Sales/Purchase data available.</p>
                        )}


                        <p>Prepayment</p>
                        {reportData && reportData.pp ? (
                          <>
                            <div>
                              
                              <table className="min-w-full bg-white border border-gray-200 shadow-md rounded-lg">
                              <thead className="bg-gray-100">
                                <tr>
                                    <th className="px-4 py-2 border-b text-left">Field Name</th>
                                    <th className="px-4 py-2 border-b text-left">Value</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr>
                                    <td className="px-4 py-2 border-b">ADVANCE RECEIVED</td>
                                    <td className="px-4 py-2 border-b">{format2Dec(reportData?.pp?.advance_received)}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">DATE OF RECEIPT</td>
                                    <td className="px-4 py-2 border-b">{reportData?.pp?.date_of_receipt || ''}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">ADVANCE PAID</td>
                                    <td className="px-4 py-2 border-b">{format2Dec(reportData?.pp?.advance_paid)}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">DATE OF PAYMENT</td>
                                    <td className="px-4 py-2 border-b">{reportData?.pp?.date_of_payment || ''}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">LC NUMBER</td>
                                    <td className="px-4 py-2 border-b">{reportData?.pp?.lc_number || ''}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">LC OPENING BANK</td>
                                    <td className="px-4 py-2 border-b">{reportData?.pp?.lc_opening_bank || ''}</td>
                                </tr>
                               
                                <tr>
                                    <td className="px-4 py-2 border-b">LC Expiry Date</td>
                                    <td className="px-4 py-2 border-b">{reportData?.pp?.lc_expiry_date || ''}</td>
                                </tr>
                                <tr>
                                    <td className="px-4 py-2 border-b">Latest Shipment Date in LC</td>
                                    <td className="px-4 py-2 border-b">{reportData?.pp?.latest_shipment_date_in_lc || ''}</td>
                                </tr>
                               
                               
                            </tbody>
                        </table>
                            </div>
                            <div className='p-2'>
                                    <p className='my-2 underline'>Lc Copy</p>
                                    {reportData.pp.lcCopy &&
                                        reportData.pp.lcCopy.map((item, index) =>
                                            item.name !== '' ? (
                                                <div key={index}>
                                                    <p className="text-sm">
                                                        {index + 1}. <a className="text-blue-800 border px-2 hover:underline" href={item.lc_copy?.startsWith('http') ? item.lc_copy : `${BACKEND_URL}${item.lc_copy?.startsWith('/') ? '' : '/'}${item.lc_copy}`} target="_blank"
                                                            rel="noopener noreferrer">{item.name}</a>
                                                    </p>
                                                </div>
                                            ) : null
                                        )}
                                    <p className='my-2 underline'>LC Ammendments</p>
                                    {reportData.pp.lcAmmendment &&
                                        reportData.pp.lcAmmendment.map((item, index) =>
                                            item.name !== '' ? (
                                                <div key={index}>
                                                    <p className="text-sm">
                                                        {index + 1}. <a className="text-blue-800 border px-2 hover:underline" href={item.lc_ammendment?.startsWith('http') ? item.lc_ammendment : `${BACKEND_URL}${item.lc_ammendment?.startsWith('/') ? '' : '/'}${item.lc_ammendment}`} target="_blank"
                                                            rel="noopener noreferrer">{item.name}</a>
                                                    </p>
                                                </div>
                                            ) : null
                                        )}
                                    <p className='my-2 underline'>Advance TT Copy</p>
                                    {reportData.pp.advanceTTCopy &&
                                        reportData.pp.advanceTTCopy.map((item, index) =>
                                            item.name !== '' ? (
                                                <div key={index}>
                                                    <p className="text-sm">
                                                        {index + 1}. <a className="text-blue-800 border px-2 hover:underline" href={item.advance_tt_copy?.startsWith('http') ? item.advance_tt_copy : `${BACKEND_URL}${item.advance_tt_copy?.startsWith('/') ? '' : '/'}${item.advance_tt_copy}`} target="_blank"
                                                            rel="noopener noreferrer">{item.name}</a>
                                                    </p>
                                                </div>
                                            ) : null
                                        )}
                                </div>
                            </>
                        ) : (
                           
                            <p>No Prepayment data available.</p>
                        )}


                        <p>S&P</p>
                        {reportData?.sp?.length > 0 ? (
                            reportData.sp.map((salespurchase, index) => (
                                <div key={index} className="mb-6">
                                    {/* Table for Sales Purchase Details */}
                                    <table className="min-w-full bg-white border border-gray-200 shadow-md rounded-lg mb-4">
                                        <thead className="bg-gray-100">
                                            <tr>
                                                <th className="px-4 py-2 border-b text-left">Field Name</th>
                                                <th className="px-4 py-2 border-b text-left">Value</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            <tr>
                                                <td className="px-4 py-2 border-b">S&P ID</td>
                                                <td className="px-4 py-2 border-b">{salespurchase.id || 'N/A'}</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">Invoice Date</td>
                                                <td className="px-4 py-2 border-b">{salespurchase.invoice_date || 'N/A'}</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">Invoice Number</td>
                                                <td className="px-4 py-2 border-b">{salespurchase.invoice_number || 'N/A'}</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">Invoice Amount</td>
                                                <td className="px-4 py-2 border-b">{format2Dec(salespurchase.invoice_amount)}</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">COMMISSION VALUE</td>
                                                <td className="px-4 py-2 border-b"></td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">BL Number</td>
                                                <td className="px-4 py-2 border-b">{salespurchase.bl_number }</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">BL FEES</td>
                                                <td className="px-4 py-2 border-b">{format2Dec(salespurchase.bl_fees)}</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">BL COLLECTION COST</td>
                                                <td className="px-4 py-2 border-b">{format2Dec(salespurchase.bl_collection_cost)}</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">BL Date</td>
                                                <td className="px-4 py-2 border-b">{salespurchase.bl_date }</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">Logitics Cost</td>
                                                <td className="px-4 py-2 border-b">{format2Dec(salespurchase.logistic_cost)}</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">LOGISTIC COST DUE DATE</td>
                                                <td className="px-4 py-2 border-b">{salespurchase.logistic_cost_due_date }</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">Liner</td>
                                                <td className="px-4 py-2 border-b">{salespurchase.liner }</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">POD</td>
                                                <td className="px-4 py-2 border-b">{salespurchase.pod }</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">POL</td>
                                                <td className="px-4 py-2 border-b">{salespurchase.pol }</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">ETD</td>
                                                <td className="px-4 py-2 border-b">{salespurchase.etd }</td>
                                            </tr>
                                            <tr>
                                                <td className="px-4 py-2 border-b">ETA</td>
                                                <td className="px-4 py-2 border-b">{salespurchase.eta }</td>
                                            </tr>
                                        </tbody>
                                    </table>

                                    {/* Table for Trade Products */}
                                    <h3 className="font-bold mb-2">S&P Products</h3>
                                    <table className="min-w-full bg-white border border-gray-200 shadow-md rounded-lg mb-4">
                                        <thead className="bg-gray-100">
                                            <tr>
                                                <th className="px-4 py-2 border-b text-left">Product Code</th>
                                                <th className="px-4 py-2 border-b text-left">Product Name</th>
                                                <th className="px-4 py-2 border-b text-left">BL Qty</th>
                                                <th className="px-4 py-2 border-b text-left">Batch Number</th>
                                                <th className="px-4 py-2 border-b text-left">Production Date</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {salespurchase.sp_product?.length > 0 ? (
                                                salespurchase.sp_product.map((product, productIndex) => (
                                                    <tr key={productIndex}>
                                                        <td className="px-4 py-2 border-b">{product.product_code || 'N/A'}</td>
                                                        <td className="px-4 py-2 border-b">{product.productName?.name || product.productName || 'N/A'}</td>
                                                        <td className="px-4 py-2 border-b">{format4Dec(product.bl_qty)}</td>
                                                        <td className="px-4 py-2 border-b">{product.batch_number}</td>
                                                        <td className="px-4 py-2 border-b">{product.production_date}</td>
                                                    </tr>
                                                ))
                                            ) : (
                                                <tr>
                                                    <td className="px-4 py-2 border-b text-center" colSpan={5}>
                                                        No trade products available.
                                                    </td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>

                                    {/* Table for Extra Costs */}
                                    <h3 className="font-bold mb-2">Extra Costs</h3>
                                    <table className="min-w-full bg-white border border-gray-200 shadow-md rounded-lg">
                                        <thead className="bg-gray-100">
                                            <tr>
                                                <th className="px-4 py-2 border-b text-left">Name</th>
                                                <th className="px-4 py-2 border-b text-left">Charge</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {salespurchase.sp_extra_charges?.length > 0 ? (
                                                salespurchase.sp_extra_charges.map((cost, costIndex) => (
                                                    <tr key={costIndex}>
                                                        <td className="px-4 py-2 border-b">{cost.name || 'N/A'}</td>
                                                        <td className="px-4 py-2 border-b">{format2Dec(cost.charge)}</td>
                                                    </tr>
                                                ))
                                            ) : (
                                                <tr>
                                                    <td className="px-4 py-2 border-b text-center" colSpan={2}>
                                                        No extra costs available.
                                                    </td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                    <div className='p-2'>
                                    <p className='my-2 underline'>Documents List</p>
                                    {salespurchase.packingList?.length > 0 ? (
                                                salespurchase.packingList.map((item, index) => (
                                                     <p className="text-sm">
                                                         {index + 1}. <a className="text-blue-800 border px-2 hover:underline" href={item.packing_list?.startsWith('http') ? item.packing_list : `${BACKEND_URL}${item.packing_list?.startsWith('/') ? '' : '/'}${item.packing_list}`} target="_blank"
                                                             rel="noopener noreferrer">{item.name}</a>
                                                     </p>
                                                ))
                                            ) : (
                                                <tr>
                                                    <td className="px-4 py-2 border-b text-center" colSpan={2}>
                                                        No documents available.
                                                    </td>
                                                </tr>
                                            )}
                                   
                                </div>
                                    <p>Payment & Finance</p>

                                    

                                    {salespurchase?.pf?.length > 0 ? (
                                        salespurchase.pf.map((pnf, costIndex) => (
                                            <div key={costIndex} className="mb-4">
                                                <table className="min-w-full bg-white border border-gray-200 shadow-md rounded-lg mb-4">
                                                    <thead className="bg-gray-100">
                                                        <tr>
                                                            <th className="px-4 py-2 border-b text-left">Field Name</th>
                                                            <th className="px-4 py-2 border-b text-left">Value</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        <tr>
                                                            <td className="px-4 py-2 border-b">Balance Payment</td>
                                                            <td className="px-4 py-2 border-b">
                                                                {format2Dec(pnf.balance_payment)}
                                                            </td>
                                                        </tr>
                                                        <tr>
                                                            <td className="px-4 py-2 border-b">Bal Payment Due Date</td>
                                                            <td className="px-4 py-2 border-b">
                                                                {pnf.balance_payment_due_date || 'N/A'}
                                                            </td>
                                                        </tr>
                                                        <tr>
                                                            <td className="px-4 py-2 border-b">Balance Payment Received</td>
                                                            <td className="px-4 py-2 border-b">
                                                                {format2Dec(pnf.balance_payment_received)}
                                                            </td>
                                                        </tr>
                                                        <tr>
                                                            <td className="px-4 py-2 border-b">Balance Payment Made</td>
                                                            <td className="px-4 py-2 border-b">
                                                                {format2Dec(pnf.balance_payment_made)}
                                                            </td>
                                                        </tr>
                                                        <tr>
                                                            <td className="px-4 py-2 border-b">Balance Payment Date</td>
                                                            <td className="px-4 py-2 border-b">
                                                                {pnf.balance_payment_date || 'N/A'}
                                                            </td>
                                                        </tr>
                                                        <tr>
                                                            <td className="px-4 py-2 border-b">NET DUE IN THIS TRADE</td>
                                                            <td className="px-4 py-2 border-b">
                                                                {format2Dec(pnf.net_due_in_this_trade)}
                                                            </td>
                                                        </tr>
                                                        <tr>
                                                            <td className="px-4 py-2 border-b">Document Released Date</td>
                                                            <td className="px-4 py-2 border-b">
                                                                {pnf.release_docs_date || 'N/A'}
                                                            </td>
                                                        </tr>
                                                        <tr>
                                                            <td className="px-4 py-2 border-b">Document Released by</td>
                                                            <td className="px-4 py-2 border-b">
                                                                {pnf.released_by || 'N/A'}
                                                            </td>
                                                        </tr>
                                                    </tbody>
                                                </table>

                                                <h3 className="font-bold mb-2">PF Charges</h3>
                                                <table className="min-w-full bg-white border border-gray-200 shadow-md rounded-lg mb-4">
                                                    <thead className="bg-gray-100">
                                                        <tr>
                                                            <th className="px-4 py-2 border-b text-left">Name</th>
                                                            <th className="px-4 py-2 border-b text-left">Charge</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {pnf.pf_charges?.length > 0 ? (
                                                            <>
                                                                {pnf.pf_charges.map((charge, chargeIndex) => (
                                                                    <tr key={chargeIndex}>
                                                                        <td className="px-4 py-2 border-b">{charge.name || 'N/A'}</td>
                                                                        <td className="px-4 py-2 border-b">{format2Dec(charge.charge)}</td>
                                                                    </tr>
                                                                ))}
                                                                <tr className="font-semibold">
                                                                    <td className="px-4 py-2 border-b">Total</td>
                                                                    <td className="px-4 py-2 border-b">
                                                                        {format2Dec(pnf.pf_charges.reduce((acc, c) => acc + (parseFloat(c.charge) || 0), 0))}
                                                                    </td>
                                                                </tr>
                                                            </>
                                                        ) : (
                                                            <tr>
                                                                <td className="px-4 py-2 border-b text-center" colSpan={2}>
                                                                    No PF charges available.
                                                                </td>
                                                            </tr>
                                                        )}
                                                    </tbody>
                                                </table>

                                                <div className='p-2'>
                                                    <p className='my-2 underline'>Documents List</p>
                                                    {pnf.pf_ttcopy?.length > 0 ? (
                                                        pnf.pf_ttcopy.map((item, index) => (
                                                             <p className="text-sm">
                                                                 {index + 1}. <a className="text-blue-800 border px-2 hover:underline" href={item.tt_copy?.startsWith('http') ? item.tt_copy : `${BACKEND_URL}${item.tt_copy?.startsWith('/') ? '' : '/'}${item.tt_copy}`} target="_blank"
                                                                     rel="noopener noreferrer">{item.name}</a>
                                                             </p>
                                                        ))
                                                    ) : (
                                                        <tr>
                                                            <td className="px-4 py-2 border-b text-center" colSpan={2}>
                                                                No documents available.
                                                            </td>
                                                        </tr>
                                                    )}

                                                </div>
                                            </div>
                                        ))
                                    ) : (
                                        <p>No Payment & Finance data available.</p>
                                    )}

                                </div>
                            ))
                        ) : (
                            <p>No S&P data available.</p>
                        )}

                        <p>P&L</p>
                        {reportData?.pl?.length > 0 ? (
                            reportData.pl.map((pl, plIndex) => {
                                // Sales side counts only commission, other charges and PF charges (same as the P&L screen)
                                const rows = [
                                    { label: 'TRN', key: 'trn', text: true },
                                    { label: 'Invoice Number', key: 'invoice_number', text: true },
                                    { label: 'Invoice Amount', key: 'invoice_amount' },
                                    { label: 'BL Qty', key: 'bl_qty' },
                                    { label: 'Total Packing Cost', key: 'packing' },
                                    { label: 'Commission Value', key: 'commission' },
                                    { label: 'BL Fees', key: 'bl_fees' },
                                    { label: 'BL Collection Cost', key: 'bl_collection_cost' },
                                    { label: 'Other Charges', key: 'other_charges' },
                                    { label: 'Logistic Cost', key: 'logistic_cost' },
                                    { label: 'PF Charges', key: 'pf_charges' },
                                    { label: 'Expense Total', key: 'expense', bold: true },
                                ];
                                const show = (side, row) => {
                                    const value = pl[side]?.[row.key];
                                    if (row.text) return value || 'N/A';
                                    return value === null || value === undefined ? '-' : format2Dec(value);
                                };
                                return (
                                    <div key={plIndex} className="mb-6">
                                        <table className="min-w-full bg-white border border-gray-200 shadow-md rounded-lg mb-4">
                                            <thead className="bg-gray-100">
                                                <tr>
                                                    <th className="px-4 py-2 border-b text-left">Field Name</th>
                                                    <th className="px-4 py-2 border-b text-left">Sales</th>
                                                    <th className="px-4 py-2 border-b text-left">Purchase</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {rows.map((row) => (
                                                    <tr key={row.key} className={row.bold ? 'font-semibold' : ''}>
                                                        <td className="px-4 py-2 border-b">{row.label}</td>
                                                        <td className="px-4 py-2 border-b">{show('sales', row)}</td>
                                                        <td className="px-4 py-2 border-b">{show('purchase', row)}</td>
                                                    </tr>
                                                ))}
                                                <tr className="font-semibold">
                                                    <td className="px-4 py-2 border-b">Total Expense (incl. Purchase Invoice)</td>
                                                    <td className="px-4 py-2 border-b" colSpan={2}>{format2Dec(pl.total_expense)}</td>
                                                </tr>
                                                <tr className="font-bold">
                                                    <td className="px-4 py-2 border-b">Profit</td>
                                                    <td className={`px-4 py-2 border-b ${pl.profit < 0 ? 'text-red-600' : 'text-green-700'}`} colSpan={2}>
                                                        {format2Dec(pl.profit)}
                                                    </td>
                                                </tr>
                                                <tr>
                                                    <td className="px-4 py-2 border-b">Profit per MT</td>
                                                    <td className="px-4 py-2 border-b" colSpan={2}>{format2Dec(pl.profit_per_mt)}</td>
                                                </tr>
                                                <tr>
                                                    <td className="px-4 py-2 border-b">Remarks</td>
                                                    <td className="px-4 py-2 border-b" colSpan={2}>{pl.remarks || 'N/A'}</td>
                                                </tr>
                                            </tbody>
                                        </table>
                                    </div>
                                );
                            })
                        ) : (
                            <p>No P&L data available.</p>
                        )}

                    </>


                ) : (
                    <p className="text-center text-gray-500">No report data available.</p>
                )}

            </div>








        </div>
    );
};

export default TradeReport;

