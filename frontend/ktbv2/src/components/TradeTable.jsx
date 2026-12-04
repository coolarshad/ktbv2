// src/components/TradeTable.js
import React, { useState, useRef, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import PrintModal from './PrintModal';
import ReactToPrint from 'react-to-print';
import axios from '../axiosConfig';
import { dateFormatter, format2Dec, format4Dec } from '../dateUtils';
import { hasPermission, canUserDeleteApproved, canUserUpdateApproved } from '../utils';

const TradeTable = ({ data, onDelete, onView, onRowClick, basePerm }) => {
  const navigate = useNavigate();
  const { user } = useAuth();

  const componentRef = useRef();
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [selectedTrade, setSelectedTrade] = useState(null);

  const handleEdit = (tradeId) => {
    navigate(`/trade-form/${tradeId}`);  // Navigate to TradeForm with tradeId
  };

  const closePrintModal = () => {
    setIsPrintModalOpen(false);
    setSelectedTrade(null);
  };

  const handlePrintClick = async (tradeId) => {
    try {
      const response = await axios.get(`/trademgt/trades/${tradeId}/`);
      // Set the fetched trade data to state
      setSelectedTrade(response.data);
      // Open the modal after everything is set
      setIsPrintModalOpen(true);
    } catch (error) {
      console.error('Error fetching trade details:', error);
    }
  };

  const flattenedData = useMemo(() => {
    const list = [];
    const sortedTrades = [...(data || [])].sort((a, b) => b.id - a.id);
    sortedTrades.forEach(trade => {
      if (trade.trade_products && trade.trade_products.length > 0) {
        trade.trade_products.forEach(product => {
          list.push({
            ...product,
            trade: trade
          });
        });
      } else {
        list.push({
          trade: trade
        });
      }
    });
    return list;
  }, [data]);

  return (
    <>
      <div className="overflow-auto max-h-[calc(100vh-270px)] min-h-[350px] bg-white rounded-lg border border-gray-200 shadow-sm relative">
        <table className="min-w-full bg-white border-collapse">
          <thead className="sticky top-0 z-30 bg-gray-100 shadow-sm">
            <tr>
              <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 left-0 z-40 bg-gray-200 min-w-[60px] max-w-[60px] w-[60px] whitespace-nowrap">ID</th>
              <th className="py-2.5 px-2 border-b border-gray-300 text-sm font-semibold sticky top-0 left-[60px] z-40 bg-gray-200 min-w-[95px] max-w-[95px] w-[95px] whitespace-nowrap overflow-hidden text-ellipsis">Trade Type</th>
              <th className="py-2.5 px-2 border-b border-gray-300 text-sm font-semibold sticky top-0 left-[155px] z-40 bg-gray-200 min-w-[115px] max-w-[115px] w-[115px] whitespace-nowrap overflow-hidden text-ellipsis border-r border-gray-300">TRN</th>
              {/* <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 left-[270px] z-40 bg-gray-200 min-w-[220px] max-w-[220px] w-[220px] whitespace-normal break-words">Company</th> */}
              <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 z-30 bg-gray-100 min-w-[220px] whitespace-nowrap">Buyer/Seller Name</th>
              <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 z-30 bg-gray-100 whitespace-nowrap">Product Name</th>
              <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 z-30 bg-gray-100 whitespace-nowrap">Product Code</th>
              <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 z-30 bg-gray-100 whitespace-nowrap">Rate</th>
              <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 z-30 bg-gray-100 whitespace-nowrap">Trade Ref Date</th>
              <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 z-30 bg-gray-100 whitespace-nowrap">Trade Approved Date</th>
              {/* <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 z-30 bg-gray-100 whitespace-nowrap">Contract Value</th> */}
              <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 z-30 bg-gray-100 whitespace-nowrap">Trade Qty</th>
              <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 z-30 bg-gray-100 whitespace-nowrap">Reviewed</th>
              <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 z-30 bg-gray-100 whitespace-nowrap">Approved</th>
              <th className="py-2.5 px-4 border-b border-gray-300 text-sm font-semibold sticky top-0 z-30 bg-gray-100 whitespace-nowrap">Status</th>
            </tr>
          </thead>
          <tbody>
            {flattenedData && flattenedData.length > 0 ? (
              flattenedData.map((row, index) => (
                <tr key={index} onClick={() => onRowClick(row.trade.id)} className="hover:bg-gray-50 transition-colors cursor-pointer">
                  <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium sticky left-0 z-10 bg-white min-w-[60px] max-w-[60px] w-[60px] whitespace-nowrap">{row.trade.id}</td>
                  <td className="py-2 px-2 border-b border-gray-200 text-sm font-medium sticky left-[60px] z-10 bg-white min-w-[95px] max-w-[95px] w-[95px] whitespace-nowrap overflow-hidden text-ellipsis" title={row.trade.trade_category}>{row.trade.trade_category}</td>
                  <td className="py-2 px-2 border-b border-gray-200 text-sm font-medium sticky left-[155px] z-10 bg-white min-w-[115px] max-w-[115px] w-[115px] whitespace-nowrap overflow-hidden text-ellipsis border-r border-gray-300" title={row.trade.trn}>{row.trade.trn}</td>
                  {/* <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium sticky left-[270px] z-10 bg-white min-w-[220px] max-w-[220px] w-[220px] whitespace-normal break-words">{row.trade.companyName?.name || '-'}</td> */}
                  <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium min-w-[220px] whitespace-normal break-words">{row.trade.customer?.name || '-'}</td>
                  <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium">{row.productName?.name || row.product_name || '-'}</td>
                  <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium">{row.product_code || '-'}</td>
                  <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium">{format4Dec(row.rate_in_usd)}</td>
                  <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium">{dateFormatter(row.trade.trd)}</td>

                  <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium">{dateFormatter(row.trade.approval_date)}</td>
                  <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium">{format4Dec(row.trade_qty)}</td>
                  {/* <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium">{trade.productCode}</td> */}
                  <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium">
                    <input type="checkbox" className="form-checkbox h-5 w-5 text-blue-600" checked={row.trade.reviewed} readOnly />
                  </td>
                  <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium">
                    <input type="checkbox" className="form-checkbox h-5 w-5 text-blue-600" checked={row.trade.approved} readOnly />
                  </td>
                  <td className="py-2 px-4 border-b border-gray-200 text-sm font-medium">
                    <div className="space-x-2">
                      {row.trade.reviewed && row.trade.approved && hasPermission(user, `print_${basePerm}`) ? (
                        <button
                          className="bg-green-500 text-white px-2 py-1 rounded"
                          onClick={(e) => { e.stopPropagation(); handlePrintClick(row.trade.id); }}
                        >
                          Print
                        </button>
                      ) : ''}
                      <button
                        className="bg-blue-500 text-white px-2 py-1 rounded"
                        onClick={(e) => { e.stopPropagation(); onView(row.trade.id); }}
                      >
                        View
                      </button>
                      {(hasPermission(user, `update_${basePerm}`) || canUserUpdateApproved(user, `update_${basePerm}`)) && (
                        <button
                          className="bg-yellow-500 text-white px-2 py-1 rounded"
                          onClick={(e) => { e.stopPropagation(); handleEdit(row.trade.id); }}
                        >
                          Edit
                        </button>
                      )}
                      {(!row.trade.approved ? hasPermission(user, `delete_${basePerm}`) : canUserDeleteApproved(user, `delete_${basePerm}`)) && (
                        <button
                          className="bg-red-500 text-white px-2 py-1 rounded"
                          onClick={(e) => { e.stopPropagation(); onDelete(row.trade.id); }}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan="13" className="py-4 text-center text-gray-500 font-medium">
                  Match Not Found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <PrintModal isOpen={isPrintModalOpen} onClose={closePrintModal}>
        {selectedTrade && (

          <div className="fixed inset-0 bg-gray-800 bg-opacity-75 flex items-center justify-center">
            <div className="bg-white w-3/4 h-5/6 p-4 overflow-auto">
              <button onClick={closePrintModal} className="float-right text-red-500">Close</button>
              {hasPermission(user, `print_${basePerm}`) && (
                <ReactToPrint documentTitle={`${selectedTrade?.trn || 'KTB'}_Approved`} trigger={() => <button>Print</button>} content={() => componentRef.current} />
              )}
              <div className="p-4 max-w-6xl mx-auto" ref={componentRef}>




                <h2 className="text-2xl mb-2 text-center">Trade Details</h2>
                <hr className='mb-2' />
                <div className="overflow-x-auto">
                  <table className="min-w-full bg-white border border-gray-200 rounded-lg shadow-sm ">
                    <thead className="bg-gray-100 border-b border-gray-200">
                      <tr>
                        <th className="py-2 px-4 text-left text-gray-700 font-semibold">Field</th>
                        <th className="py-2 px-4 text-left text-gray-700 font-semibold">Value</th>
                      </tr>
                    </thead>

                    <tbody>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Company </td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.companyName.name}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">TRN </td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.trn}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">TRD </td>
                        <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedTrade.trd)}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Trade Approved Date</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.approval_date ? dateFormatter(selectedTrade.approval_date) : 'Not Approved'}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Trade Type </td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.trade_type}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Trade Category </td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.trade_category}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Country of Origin </td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.country_of_origin}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Customer Company Name </td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.customer.name}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Address </td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.address}</td>
                      </tr>

                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Currency Selection </td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.currency.name}</td>
                      </tr>

                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Exchange Rate </td>
                        <td className="py-2 px-4 text-gray-800">{format4Dec(selectedTrade.exchange_rate)}</td>
                      </tr>

                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Commission Agent</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.commission_agent}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Contract Value</td>
                        <td className="py-2 px-4 text-gray-800">{format2Dec(selectedTrade.contract_value)}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Payment Term</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.paymentTerm.name}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Advance Value to Receive</td>
                        <td className="py-2 px-4 text-gray-800">{format2Dec(selectedTrade.advance_value_to_receive)}</td>
                      </tr>

                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Commission Value</td>
                        <td className="py-2 px-4 text-gray-800">{format2Dec(selectedTrade.commission_value)}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Logistic Provider</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.logistic_provider}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Estimated Logistic Cost</td>
                        <td className="py-2 px-4 text-gray-800">{format2Dec(selectedTrade.estimated_logistic_cost)}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Logistic Cost Tolerance</td>
                        <td className="py-2 px-4 text-gray-800">{format2Dec(selectedTrade.logistic_cost_tolerence)}</td>
                      </tr>
                      {/* <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Logistic Cost Remarks</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.logistic_cost_remarks}</td>
                      </tr> */}
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Bank Name Address</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.bank.name}, {selectedTrade.bank.address}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Account Number</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.account_number}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">SWIFT Code</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.swift_code}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Incoterm</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.incoterm}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">POL</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.pol}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">POD</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.pod}</td>
                      </tr>


                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">ETD</td>
                        <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedTrade.etd)}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">ETA</td>
                        <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedTrade.eta)}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Remarks</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.remarks}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Trader Name</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.trader_name}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Insurance Policy Number</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.insurance_policy_number}</td>
                      </tr>

                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Shipper in BL</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.shipper_in_bl}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Consignee in BL</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.consignee_in_bl}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Notify Party in BL</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.notify_party_in_bl}</td>
                      </tr>

                      {/* <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Container Shipment Size</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.shipmentSize.name}</td>
                      </tr> */}
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">BL Fee</td>
                        <td className="py-2 px-4 text-gray-800">{format2Dec(selectedTrade.bl_fee)}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">BL Fee Remarks</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.bl_fee_remarks}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Reviewed</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.reviewed ? 'Yes' : 'No'}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Approved</td>
                        <td className="py-2 px-4 text-gray-800">{selectedTrade.approved ? 'Yes' : 'No'}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>


                <h3 className="text-lg mt-4 text-center">Trade Products</h3>
                <div className="overflow-x-auto">
                  {selectedTrade.tradeProducts.map((product, index) => (
                    <div key={index} className="grid grid-cols-3 gap-2 mb-4 p-4 border border-gray-200 rounded-md shadow-sm bg-white">

                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Product Code:</span>
                        <span>{product.product_code}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Product Name:</span>
                        <span>{product.productName.name}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Product Name for Client:</span>
                        <span>{product.product_name_for_client || '-'}</span>
                      </div>
                      {/* <div className="flex flex-col">
                        <span className="font-medium">LOI:</span>
                        <span>{product.loi || '-'}</span>
                      </div> */}
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">HS Code:</span>
                        <span>{product.hs_code}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Total Contract Qty:</span>
                        <span>{format4Dec(product.total_contract_qty)}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Total Contract Qty Unit:</span>
                        <span>{product.total_contract_qty_unit}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Tolerance(%):</span>
                        <span>{format2Dec(product.tolerance)}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Contract Balance Qty:</span>
                        <span>{format4Dec(product.contract_balance_qty)}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Contract Balance Qty Unit:</span>
                        <span>{product.contract_balance_qty_unit}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Trade Qty:</span>
                        <span>{format4Dec(product.trade_qty)}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Trade Qty Unit:</span>
                        <span>{product.trade_qty_unit}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Selected Currency Rate:</span>
                        <span>{format4Dec(product.selected_currency_rate)}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Rate in USD:</span>
                        <span>{format4Dec(product.rate_in_usd)}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Product Value:</span>
                        <span>{format2Dec(product.product_value)}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Mode of Packing:</span>
                        <span>{product.packing.name}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Rate of Each Packing:</span>
                        <span>{format4Dec(product.rate_of_each_packing)}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Qty of Packing:</span>
                        <span>{format4Dec(product.qty_of_packing)}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Total Packing Cost:</span>
                        <span>{format2Dec(product.total_packing_cost)}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Packaging Supplier:</span>
                        <span>{product.supplier.name}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Markings in Packaging:</span>
                        <span>{product.markings_in_packaging}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Commission Rate:</span>
                        <span>{format4Dec(product.commission_rate)}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Total Commission:</span>
                        <span>{format2Dec(product.total_commission)}</span>
                      </div>
                      <div className="flex flex-col border-b border-gray-200">
                        <span className="font-medium">Reference Product Code:</span>
                        <span>{product.ref_product_code}</span>
                      </div>
                      <div className="flex flex-col ">
                        <span className="font-medium">Reference TRN:</span>
                        <span>{product.ref_trn}</span>
                      </div>
                      <tr className="flex flex-col">
                        <td className="font-medium">Container Shipment Size</td>
                        <span>{product.shipmentSize.name}</span>
                      </tr>
                      <tr className="flex flex-col">
                        <td className="font-medium">Logistic Cost</td>
                        <span>{format2Dec(product.logistic)}</span>
                      </tr>
                      <tr className="flex flex-col">
                        <td className="font-medium">Logistic Remark</td>
                        <span>{product.logistic_remark}</span>
                      </tr>
                    </div>
                  ))}
                </div>


                <h3 className="text-lg mt-4 text-center">Trade Extra Costs</h3>
                <table className="min-w-full bg-white">
                  <thead>
                    <tr>
                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Extra Cost</th>
                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Extra Cost Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedTrade.trade_extra_costs.map(cost => (
                      <tr key={cost.id}>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{format2Dec(cost.extra_cost)}</td>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{cost.extra_cost_remarks}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>




                {/* Notified Users Section */}
                <div className="mt-4 p-4 border-t border-gray-200 bg-gray-50 rounded">
                  <h3 className="text-md font-semibold mb-2">Notified Users (Email)</h3>
                  {selectedTrade?.notified_users_emails?.length > 0 ? (
                    <ul className="list-disc pl-5">
                      {selectedTrade.notified_users_emails.map((email, idx) => (
                        <li key={idx} className="text-sm text-gray-700">{email}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-gray-500">No users have been notified for this record.</p>
                  )}
                </div>
              </div>
            </div>
          </div>)}
      </PrintModal>
    </>
  );
};

export default TradeTable;
