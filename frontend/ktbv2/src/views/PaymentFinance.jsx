import { useNavigate, useSearchParams } from 'react-router-dom';
import axios from '../axiosConfig';
import React, { useEffect, useState, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { hasPermission } from '../utils';
import Pagination from '../components/Pagination';
import PFTable from "../components/PFTable"
import FilterComponent from "../components/FilterComponent";
import Modal from '../components/Modal';
import MultiUserSelector from '../components/MultiUserSelector';
import { BASE_URL } from '../utils';
import { paymentDueDate, calculateRemainingContractValue, calculatePFCommissionValue, dateFormatter, format2Dec, format4Dec } from '../dateUtils';
import ReactToPrint from 'react-to-print';
import Loading from '../components/Loading';

function PaymentFinance() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const componentRef = useRef();
  const [pfData, setPFData] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedPF, setPF] = useState(null);
  const [notifiedUsers, setNotifiedUsers] = useState([]);
  const [notificationMessage, setNotificationMessage] = useState("");

  const BACKEND_URL = BASE_URL || "http://localhost:8000";

  const fetchData = async () => {
    try {
      const params = { page: currentPage };
      const status = searchParams.get('reviewed') ?? searchParams.get('status');
      if (status !== null && status !== '') {
        params.reviewed = status;
      }
      const response = await axios.get('/trademgt/payment-finances/', { params });
      if (response.data && response.data.results) {
        setPFData(response.data.results);
        setTotalItems(response.data.count);
      } else {
        setPFData(response.data || []);
        setTotalItems(response.data ? response.data.length : 0);
      }
    } catch (error) {
      setError('Failed to fetch trade data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [currentPage, searchParams]);

  const handleDelete = async (id) => {
    const confirmed = window.confirm('Are you sure you want to delete this Payment/Finance?');
    if (confirmed) {
      try {
        await axios.delete(`/trademgt/payment-finances/${id}/`);
        setPFData(pfData.filter(data => data.id !== id));
        alert('Payment/Finance deleted successfully.');
      } catch (error) {
        console.error('Error deleting Payment/Finance:', error);
        alert(error.response?.data?.error || error.response?.data?.detail || 'Failed to delete Payment/Finance.');
      }
    }
  };

  const handleAddPreSPClick = () => {
    navigate('/payment-finance-form');
  };


  const handleFilter = (filters, isPageChange = false) => {
    if (filters && filters.results) {
      setPFData(filters.results);
      setTotalItems(filters.count);
    } else {
      setPFData(filters || []);
      setTotalItems(filters ? filters.length : 0);
    }
    if (!isPageChange) {
      setCurrentPage(1);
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
      await axios.get(`/trademgt/payment-finances-review/${selectedPF.id}/?${params.toString()}`);
     
      setIsModalOpen(false);
      setPF(null);
      setNotifiedUsers([]);
      setNotificationMessage("");
      window.location.reload();
    } catch (error) {
      console.error('Error reviewing trade:', error);
      // Optionally, handle the error (e.g., show a user-friendly error message)
    }
  };

  const handleViewClick = async (tradeId) => {
    try {
      const response = await axios.get(`/trademgt/payment-finances/${tradeId}/`);
      setPF(response.data);
      setIsModalOpen(true);
    } catch (error) {
      console.error('Error fetching trade details:', error);
    }
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setPF(null);
    setNotifiedUsers([]);
    setNotificationMessage("");
  };



  const fieldOptions = [
    { value: 'sp__trn__trn', label: 'S&P' },  // Trade TRN field in PreSalePurchase filter
    // { value: 'trn__company', label: 'Company' },
    // { value: 'trn__trade_type', label: 'Trade Type' },
    { value: 'batch_number', label: 'Batch Number' },
    { value: 'payment_mode', label: 'Payment Mode' },
    { value: 'status_of_payment', label: 'Status Of Payment' },
    { value: 'shipment_status', label: 'Shipment Status' },
    { value: 'production_date', label: 'Production Date' },
    { value: 'remarks', label: 'Remarks' },
  ];


  if (loading) return <Loading />;
  if (error) return <p>{error}</p>;

  const currentItems = pfData || [];
  const paginate = (pageNumber) => setCurrentPage(pageNumber);

    




  return (
    <>
      <div className="w-full h-full rounded bg-slate-200 p-3 flex flex-col">
        <div className="sticky top-0 z-20 bg-slate-200 pt-1 pb-1">
          <div className="flex items-center justify-between mb-1">
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-bold text-gray-800">Payment and Finance Details</h1>
              {hasPermission(user, 'create_payment_finance') && (
                <button
                  onClick={handleAddPreSPClick}
                  className="bg-blue-600 hover:bg-blue-700 text-white w-7 h-7 rounded-md font-bold flex items-center justify-center transition shadow-sm text-base leading-none"
                  title="Create New Payment/Finance"
                >
                  +
                </button>
              )}
            </div>
          </div>
          <div>
            <FilterComponent onFilter={handleFilter} apiEndpoint={'/trademgt/payment-finances/'} 
              fieldOptions={fieldOptions} downloadUrl="/excel/export/pf/" fileName="Payment_Finance_export" statusField="reviewed" currentPage={currentPage}
            />
          </div>
        </div>
        <div className="rounded py-1 flex-1">
          <PFTable data={currentItems} onDelete={handleDelete} onView={handleViewClick} basePerm="payment_finance" />
          <div className="mt-2">
            <Pagination itemsPerPage={15} totalItems={totalItems} paginate={paginate} currentPage={currentPage} />
          </div>
        </div>
      </div>
      <Modal isOpen={isModalOpen} onClose={closeModal}>
        {selectedPF && (
          <div className="fixed inset-0 bg-gray-800 bg-opacity-75 flex items-center justify-center">
            <div className="bg-white w-3/4 h-3/4 p-4 overflow-auto">
              <button onClick={closeModal} className="float-right text-red-500">Close</button>
              {hasPermission(user, 'print_payment_finance') && (
                <ReactToPrint trigger={() => <button>Print</button>} content={() => componentRef.current} />
              )}
              <div className="p-3 max-w-8xl mx-auto" ref={componentRef}>
              <h2 className="text-2xl mb-2 text-center">P&F Details</h2>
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
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">TRN </td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.trn.trn}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Date </td>
                      <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedPF.date)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">S&P ID </td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.id}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Trade Type </td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.trn.trade_type}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Buyer/Seller Name </td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.prepayment.kyc.name}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Invoice Amount </td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedPF.sp.invoice_amount)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Invoice Number </td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.invoice_number}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Invoice Date </td>
                      <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedPF.sp.invoice_date)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">BL Number </td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.bl_number}</td>
                    </tr>

                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Advance Recived</td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedPF.sp.prepayment.advance_received)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Advance Paid</td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedPF.sp.prepayment.advance_paid)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Advance Recived/Paid Date </td>
                      <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedPF.sp.prepayment.date_of_receipt)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Balance Payment </td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(calculateRemainingContractValue(selectedPF.sp))}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Balance Payment Due Date </td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.trn.paymentTerm.payment_within == 'NA' ? 'NA' : dateFormatter(paymentDueDate(selectedPF.sp))}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Balance Payment Received </td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedPF.balance_payment_received)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Balance Payment Made </td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedPF.balance_payment_made)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Balance Payment Date </td>
                      <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedPF.balance_payment_date)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Advance Adjusted </td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedPF.advance_adjusted)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Net Due In This Trade </td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedPF.net_due_in_this_trade)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Payment Mode </td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.trn.paymentTerm.name}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Status of Payments/Maturity/Documents</td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.status_of_payment}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Logistic Cost</td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedPF.sp.logistic_cost)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Logistic Provider</td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.trn.logistic_provider}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Logistic Cost Due Date</td>
                      <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedPF.sp.logistic_cost_due_date)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Commission Agent</td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.trn.commission_agent}</td>
                    </tr>

                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Commission Agent Value </td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(calculatePFCommissionValue(selectedPF))}</td>
                    </tr>
                    {/* <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">BL Fees</td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.bl_fee}</td>
                    </tr> */}
                    {/* <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">BL Collection Cost</td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.bl_collection_cost}</td>
                    </tr> */}
                  
                    {/* <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Status of Shipment</td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.shipment_status}</td>
                    </tr> */}
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Remarks From Sales/Purchase</td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.remarks}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Trader Name</td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.trn.trader_name}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Insurance Policy Number</td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.sp.trn.insurance_policy_number}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Documents To Release </td>
                      <td className="py-2 px-4 text-gray-800">{selectedPF.release_docs}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Documents To Release Date </td>
                      <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedPF.release_docs_date)}</td>
                    </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Remarks</td>
                        <td className="py-2 px-4 text-gray-800">{selectedPF.remarks}</td>
                      </tr>
                      <tr className="border-b border-gray-200">
                        <td className="py-2 px-4 text-gray-600 font-medium capitalize">Reviwed</td>
                        <td className="py-2 px-4 text-gray-800">{selectedPF.reviewed ? 'Yes' : 'No'}</td>
                      </tr>

                  </tbody>
                </table>
                <h3 className="text-lg mt-4 text-center">S&P Products</h3>
                <table className="min-w-full bg-white border">
                  <thead>
                    <tr>

                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Product Name</th>
                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">BL Quantity</th>
                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Unit</th>
                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Batch number</th>
                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Production Date</th>
                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Total Packing Cost</th>
                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Packaging Supplier</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedPF.sp.sp_product?.map(product => {
                      const tradeProduct = selectedPF.sp.trn?.trade_products?.find(
                        item => item.product_name === product.product_name && item.product_code === product.product_code
                      );
                      return (
                      <tr key={product.id}>

                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{product.productName.name}</td>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{format4Dec(product.bl_qty)}</td>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{product.trade_qty_unit}</td>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{product.batch_number}</td>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{product.production_date}</td>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{format2Dec(tradeProduct?.total_packing_cost)}</td>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{tradeProduct?.supplier?.name || '-'}</td>

                      </tr>
                      );
                    })}
                  </tbody>
                </table>
                <h3 className="text-lg mt-4 text-center">S&P Extra Charges</h3>
                <table className="min-w-full bg-white border">
                  <thead>
                    <tr>
                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Charge Name</th>
                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Charge</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedPF.sp.sp_extra_charges?.map(product => (
                      <tr key={product.id}>

                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{product.name}</td>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{format2Dec(product.charge)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <h3 className="text-lg mt-4 text-center">P&F Extra Charges</h3>
                <table className="min-w-full bg-white">
                  <thead>
                    <tr>
                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Name</th>
                      <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Charge</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedPF.pfCharges.map(cost => (
                      <tr key={cost.id}>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{cost.name}</td>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{format2Dec(cost.charge)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <h3 className="text-lg mt-4 text-center underline">TT Copy</h3>
                {selectedPF.ttCopies &&
                  selectedPF.ttCopies.map((item, index) =>
                    item.name !== '' ? (
                      <div key={index}>
                        <p className="text-center text-sm">
                          {index + 1}. <a href={item.tt_copy?.startsWith('http') ? item.tt_copy : `${BACKEND_URL}${item.tt_copy?.startsWith('/') ? '' : '/'}${item.tt_copy}`} target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-800 border px-2 hover:underline">{item.name}</a>
                        </p>
                      </div>
                    ) : null
                  )}
              </div>
              </div>

              {!selectedPF.reviewed && (
                <div className="mt-6 border-t pt-4">
                  <MultiUserSelector 
                    selectedUsers={notifiedUsers} 
                    onChange={setNotifiedUsers} 
                    message={notificationMessage}
                    onMessageChange={setNotificationMessage}
                  />
                </div>
              )}

              {selectedPF.reviewed ? '' : 
               hasPermission(user, 'review_payment_finance') && (
                 <div className='grid grid-cols-3 gap-4 mt-4 mb-4'>
                   <button onClick={reviewTrade} className="bg-blue-500 text-white p-2 rounded col-span-3">Review</button>
                 </div>
               )
             }
              {/* Notified Users Section */}
              <div className="mt-4 p-4 border-t border-gray-200 bg-gray-50 rounded">
                <h3 className="text-md font-semibold mb-2">Notified Users (Email)</h3>
                {selectedPF?.notified_users_emails?.length > 0 ? (
                  <ul className="list-disc pl-5">
                    {selectedPF.notified_users_emails.map((email, idx) => (
                      <li key={idx} className="text-sm text-gray-700">{email}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-gray-500">No users have been notified for this record.</p>
                )}
              </div>
            </div>
          </div>
        )}

      </Modal>
    </>

  )
}

export default PaymentFinance