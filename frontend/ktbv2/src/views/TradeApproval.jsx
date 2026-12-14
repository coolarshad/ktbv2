import NavBar from "../components/NavBar"
import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { hasPermission } from '../utils';
import Pagination from '../components/Pagination';
import TradeTable from "../components/TradeTable"
import { useNavigate, useSearchParams } from 'react-router-dom';
import axios from '../axiosConfig';
import FilterComponent from "../components/FilterComponent";
import Modal from '../components/Modal';
import MultiUserSelector from '../components/MultiUserSelector';
import { BASE_URL } from "../utils";
import { dateFormatter, format2Dec, format4Dec } from '../dateUtils';
import Loading from '../components/Loading';

function TradeApproval() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isInsurancePending = searchParams.get('insurance_pending') === 'true';

  const [tradeData, setTradeData] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedTrade, setSelectedTrade] = useState(null);
  const [notifiedUsers, setNotifiedUsers] = useState([]);
  const [notificationMessage, setNotificationMessage] = useState('');
  const BACKEND_URL = BASE_URL || "http://localhost:8000";

  const fetchTradeData = async () => {
    try {
      const insParam = isInsurancePending ? '&insurance_pending=true' : '';
      const response = await axios.get(`/trademgt/trades/?pending=true${insParam}&page=${currentPage}`);
      if (response.data && response.data.results) {
        setTradeData(response.data.results);
        setTotalItems(response.data.count);
      } else {
        setTradeData(response.data || []);
        setTotalItems(response.data ? response.data.length : 0);
      }
    } catch (error) {
      setError('Failed to fetch trade data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTradeData();
  }, [currentPage, isInsurancePending]);

  const handleDelete = async (tradeId) => {
    const confirmed = window.confirm('Are you sure you want to delete this trade?');
    if (confirmed) {
      try {
        await axios.delete(`/trademgt/trades/${tradeId}/`);
        setTradeData(tradeData.filter(trade => trade.id !== tradeId));
        alert('Trade deleted successfully.');
      } catch (error) {
        console.error('Error deleting trade:', error);
        alert(error.response?.data?.error || error.response?.data?.detail || 'Failed to delete trade.');
      }
    }
  };

  const handleAddTradeClick = () => {
    navigate('/trade-form');
  };

  const handleViewClick = async (tradeId) => {
    try {
      const response = await axios.get(`/trademgt/trades/${tradeId}/`);
      setSelectedTrade(response.data);
      console.log(response.data)
      setIsModalOpen(true);
    } catch (error) {
      console.error('Error fetching trade details:', error);
    }
  };

  const handleRowClick = async (tradeId) => {
    // try {
    //   const response = await axios.get(`/trademgt/trades/${tradeId}/`);
    //   setSelectedTrade(response.data);
    //   setIsModalOpen(true);
    // } catch (error) {
    //   console.error('Error fetching trade details:', error);
    // }
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setSelectedTrade(null);
    setNotifiedUsers([]);
    setNotificationMessage('');
  };

  const approveTrade = async () => {
    if (!notifiedUsers || notifiedUsers.length === 0) {
      alert("Please select at least one user to notify before approving.");
      return;
    }
    try {
      const params = new URLSearchParams();
      notifiedUsers.forEach(id => params.append('notifiedUsers[]', id));
      if (notificationMessage) {
        params.append('notification_message', notificationMessage);
      }
      await axios.get(`/trademgt/tradeapprove/${selectedTrade.id}/?${params.toString()}`);

      setIsModalOpen(false);
      setSelectedTrade(null);
      setNotifiedUsers([]);
      setNotificationMessage('');
      window.location.reload();
    } catch (error) {
      console.error('Error approving trade:', error);
      // Optionally, handle the error (e.g., show a user-friendly error message)
    }
  };
  const reviewTrade = async () => {
    if (!notifiedUsers || notifiedUsers.length === 0) {
      alert("Please select at least one user to notify before reviewing.");
      return;
    }
    try {
      const params = new URLSearchParams();
      notifiedUsers.forEach(id => params.append('notifiedUsers[]', id));
      if (notificationMessage) {
        params.append('notification_message', notificationMessage);
      }
      await axios.get(`/trademgt/tradereview/${selectedTrade.id}/?${params.toString()}`);

      setIsModalOpen(false);
      setSelectedTrade(null);
      setNotifiedUsers([]);
      setNotificationMessage('');
      window.location.reload();
    } catch (error) {
      console.error('Error reviewing trade:', error);
      // Optionally, handle the error (e.g., show a user-friendly error message)
    }
  };

  const handleFilter = (filters, isPageChange = false) => {
    if (filters && filters.results) {
      setTradeData(filters.results);
      setTotalItems(filters.count);
    } else {
      setTradeData(filters || []);
      setTotalItems(filters ? filters.length : 0);
    }
    if (!isPageChange) {
      setCurrentPage(1);
    }
  };

  if (loading) return <Loading />;
  if (error) return <p>{error}</p>;

  const currentItems = tradeData || [];
  const paginate = (pageNumber) => setCurrentPage(pageNumber);


  return (
    <>
      <div className="w-full h-full rounded bg-slate-200 p-3 flex flex-col">
        <div className="sticky top-0 z-20 bg-slate-200 pt-1 pb-1">
          <div className="flex items-center justify-between mb-1">
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-bold text-gray-800">Trade Approvals</h1>
              {hasPermission(user, 'create_trade_approval') && (
                <button
                  onClick={handleAddTradeClick}
                  className="bg-blue-600 hover:bg-blue-700 text-white w-7 h-7 rounded-md font-bold flex items-center justify-center transition shadow-sm text-base leading-none"
                  title="Create New Trade"
                >
                  +
                </button>
              )}
            </div>
          </div>
          <div>
            <FilterComponent flag={1} onFilter={handleFilter} apiEndpoint={'/trademgt/trades/'} fieldOptions={[
              { value: 'trn', label: 'TRN' },
              { value: 'company', label: 'Company' },
            ]} extraParams={{ pending: true }} downloadUrl="/excel/export/trade/" fileName="Trade_Approval_export" currentPage={currentPage} />
          </div>
        </div>
        <div className="rounded py-1 flex-1">
          <TradeTable data={currentItems} onDelete={handleDelete} onView={handleViewClick} onRowClick={handleRowClick} basePerm="trade_approval" />
          <div className="mt-2">
            <Pagination itemsPerPage={15} totalItems={totalItems} paginate={paginate} currentPage={currentPage} />
          </div>
        </div>
      </div>
      {/* <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} trade={selectedTrade} /> */}
      <Modal isOpen={isModalOpen} onClose={closeModal}>
        {selectedTrade && (
          <div className="fixed inset-0 bg-gray-800 bg-opacity-75 flex items-center justify-center">
            <div className="bg-white w-3/4 h-3/4 p-4 overflow-auto">
              <button onClick={closeModal} className="float-right text-red-500">Close</button>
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
                      <td className="py-2 px-4 text-gray-800">{selectedTrade.companyName?.name}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">TRN </td>
                      <td className="py-2 px-4 text-gray-800">{selectedTrade.trn}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Date </td>
                      <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedTrade.trd)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">TRD</td>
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
                      <td className="py-2 px-4 text-gray-800">{selectedTrade.bank.name}</td>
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
                    <td className="py-2 px-4 text-gray-800">{selectedTrade.shipmentSize?.name}</td>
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


              <h3 className="text-lg mt-4 text-center">Trade Products</h3>
              <div className="overflow-x-auto">
                {selectedTrade.tradeProducts.map((product, index) => (
                  <div key={index} className="grid grid-cols-3 gap-2 mb-4 p-4 border border-gray-200 rounded-md shadow-sm bg-white">

                    <div className="flex flex-col">
                      <span className="font-medium">Product Code:</span>
                      <span>{product.product_code}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Product Name:</span>
                      <span>{product.productName.name}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Product Name for Client:</span>
                      <span>{product.product_name_for_client || '-'}</span>
                    </div>
                    {product?.loi && (
                      <div className="flex flex-col">
                        <span className="font-medium">LOI:</span>
                        <span>
                          <a
                            href={product.loi?.startsWith('http') ? product.loi : `${BACKEND_URL}${product.loi?.startsWith('/') ? '' : '/'}${product.loi}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-800 border px-2 hover:underline"
                          >
                            View
                          </a>
                        </span>
                      </div>
                    )}
                    {product?.specs && (
                      <div className="flex flex-col">
                        <span className="font-medium">Specs:</span>
                        <span>
                          <a
                            href={product.specs?.startsWith('http') ? product.specs : `${BACKEND_URL}${product.specs?.startsWith('/') ? '' : '/'}${product.specs}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-800 border px-2 hover:underline"
                          >
                            View
                          </a>
                        </span>
                      </div>
                    )}
                    <div className="flex flex-col">
                      <span className="font-medium">HS Code:</span>
                      <span>{product.hs_code}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Total Contract Qty:</span>
                      <span>{format4Dec(product.total_contract_qty)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Total Contract Qty Unit:</span>
                      <span>{product.total_contract_qty_unit}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Tolerance(%):</span>
                      <span>{format2Dec(product.tolerance)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Contract Balance Qty:</span>
                      <span>{format4Dec(product.contract_balance_qty)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Contract Balance Qty Unit:</span>
                      <span>{product.contract_balance_qty_unit}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Trade Qty:</span>
                      <span>{format4Dec(product.trade_qty)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Trade Qty Unit:</span>
                      <span>{product.trade_qty_unit}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Selected Currency Rate:</span>
                      <span>{format4Dec(product.selected_currency_rate)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Rate in USD:</span>
                      <span>{format4Dec(product.rate_in_usd)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Product Value:</span>
                      <span>{format2Dec(product.product_value)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Mode of Packing:</span>
                      <span>{product.packing.name}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Rate of Each Packing:</span>
                      <span>{format4Dec(product.rate_of_each_packing)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Qty of Packing:</span>
                      <span>{format4Dec(product.qty_of_packing)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Total Packing Cost:</span>
                      <span>{format2Dec(product.total_packing_cost)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Packaging Supplier:</span>
                      <span>{product.supplier.name}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Markings in Packaging:</span>
                      <span>{product.markings_in_packaging}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Commission Rate:</span>
                      <span>{format4Dec(product.commission_rate)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Total Commission:</span>
                      <span>{format2Dec(product.total_commission)}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium">Reference Product Code:</span>
                      <span>{product.ref_product_code}</span>
                    </div>
                    <div className="flex flex-col">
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

              {(!selectedTrade.approved || !selectedTrade.reviewed) && (
                <div className="mt-6 border-t pt-4">
                  <MultiUserSelector
                    selectedUsers={notifiedUsers}
                    onChange={setNotifiedUsers}
                    message={notificationMessage}
                    onMessageChange={setNotificationMessage}
                  />
                </div>
              )}

              {selectedTrade.reviewed ? '' :
                hasPermission(user, 'review_trade_approval') && (
                  <div className='grid grid-cols-3 gap-4 mt-4 mb-4'>
                    <button onClick={reviewTrade} className="bg-blue-500 text-white p-2 rounded col-span-3">Review</button>
                  </div>
                )}
              {selectedTrade.approved ? '' :
                hasPermission(user, 'approve_trade_approval') && (
                  <div className='grid grid-cols-3 gap-4 mt-4 mb-4'>
                    <button onClick={approveTrade} className="bg-blue-500 text-white p-2 rounded col-span-3">Approve</button>
                  </div>
                )}
            </div>
          </div>
        )}
      </Modal>
    </>

  )
}

export default TradeApproval