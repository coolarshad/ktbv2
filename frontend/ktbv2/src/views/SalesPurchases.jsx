import SPTable from "../components/SPTable"
import { useNavigate, useSearchParams } from 'react-router-dom';
import axios from '../axiosConfig';
import React, { useEffect, useState, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { hasPermission } from '../utils';
import Pagination from '../components/Pagination';
import FilterComponent from "../components/FilterComponent";
import Modal from '../components/Modal';
import MultiUserSelector from '../components/MultiUserSelector';
import ReactToPrint from 'react-to-print';
import { BASE_URL } from '../utils'; 
import { dateFormatter, calculatePFCommissionValue, format2Dec, format4Dec } from "../dateUtils";
import Loading from '../components/Loading';

function SalesPurchases() {
  const { user } = useAuth();
  const componentRef = useRef();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [spData, setSPData] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedSP, setSP] = useState(null);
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
      const response = await axios.get('/trademgt/sales-purchases/', { params });
      if (response.data && response.data.results) {
        setSPData(response.data.results);
        setTotalItems(response.data.count);
      } else {
        setSPData(response.data || []);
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
    const confirmed = window.confirm('Are you sure you want to delete this Sale/Purchase?');
    if (confirmed) {
      try {
        await axios.delete(`/trademgt/sales-purchases/${id}/`);
        setSPData(spData.filter(data => data.id !== id));
        alert('Sales/Purchase deleted successfully.');
      } catch (error) {
        console.error('Error deleting Sales/Purchase:', error);
        alert(error.response?.data?.error || error.response?.data?.detail || 'Failed to delete Sales/Purchase.');
      }
    }
  };

  const handleAddSPClick = () => {
    navigate('/sales-purchase-form');
  };

  const handleFilter = (filters, isPageChange = false) => {
    if (filters && filters.results) {
      setSPData(filters.results);
      setTotalItems(filters.count);
    } else {
      setSPData(filters || []);
      setTotalItems(filters ? filters.length : 0);
    }
    if (!isPageChange) {
      setCurrentPage(1);
    }
  };

  const handleViewClick = async (tradeId) => {
    try {
      const response = await axios.get(`/trademgt/sales-purchases/${tradeId}/`);
      setSP(response.data);
      setIsModalOpen(true);
    } catch (error) {
      console.error('Error fetching trade details:', error);
    }
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setSP(null);
    setNotifiedUsers([]);
    setNotificationMessage("");
  };

  const getSPData = (data, product_code, product_name) => {
    return data.find(
        item => item.product_name === product_name && item.product_code === product_code
    ) || '';
};

  const approveSP = async () => {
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
      await axios.get(`/trademgt/sales-purchases-approve/${selectedSP.id}/?${params.toString()}`);
      setIsModalOpen(false);
      setSP(null);
      setNotifiedUsers([]);
      setNotificationMessage("");
      // Reload the page
      window.location.reload();
    } catch (error) {
      console.error('Error approving Sales/Purchase:', error);
      // Optionally, handle the error (e.g., show a user-friendly error message)
    }
  };

  const fieldOptions = [
    { value: 'trn__trn', label: 'TRN' },  // Trade TRN field in PreSalePurchase filter
    { value: 'trn__company', label: 'Company' },
    { value: 'trn__trade_type', label: 'Trade Type' },
    { value: 'invoice_number', label: 'Invoice Number' },
    { value: 'bl_number', label: 'BL Number' },
    { value: 'bl_date', label: 'BL Date' },
    { value: 'invoice_date', label: 'Invoice Date' },
    { value: 'packaging_supplier', label: 'Packaging Supplier' },
    { value: 'logistic_provider', label: 'Logistic Supplier' },
    { value: 'batch_number', label: 'Batch Number' },
    { value: 'production_date', label: 'Production Date' },
    { value: 'remarks', label: 'Remarks' },
  ];

  if (loading) return <Loading />;
  if (error) return <p>{error}</p>;

  const currentItems = spData || [];
  const paginate = (pageNumber) => setCurrentPage(pageNumber);

    






  return (
    <>
      <div className="w-full h-full rounded bg-slate-200 p-3 flex flex-col">
        <div className="sticky top-0 z-20 bg-slate-200 pt-1 pb-1">
          <div className="flex items-center justify-between mb-1">
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-bold text-gray-800">Sales and Purchase Details</h1>
              {hasPermission(user, 'create_sales_purchases') && (
                <button
                  onClick={handleAddSPClick}
                  className="bg-blue-600 hover:bg-blue-700 text-white w-7 h-7 rounded-md font-bold flex items-center justify-center transition shadow-sm text-base leading-none"
                  title="Create New Sales/Purchase"
                >
                  +
                </button>
              )}
            </div>
          </div>
          <div>
            <FilterComponent onFilter={handleFilter} apiEndpoint={'/trademgt/sales-purchases'}
              fieldOptions={fieldOptions} downloadUrl="/excel/export/sp/" fileName="Sales_Purchases_export" statusField="reviewed" currentPage={currentPage}
            />
          </div>
        </div>
        <div className="rounded py-1 flex-1">
          <SPTable data={currentItems} onDelete={handleDelete} onView={handleViewClick} basePerm="sales_purchases" />
          <div className="mt-2">
            <Pagination itemsPerPage={15} totalItems={totalItems} paginate={paginate} currentPage={currentPage} />
          </div>
        </div>
      </div>
      <Modal isOpen={isModalOpen} onClose={closeModal}>
        {selectedSP && (
          <div className="fixed inset-0 bg-gray-800 bg-opacity-75 flex items-center justify-center">
            <div className="bg-white w-3/4 h-3/4 p-4 overflow-auto">
            <button onClick={closeModal} className="float-right text-red-500">Close</button>
              {hasPermission(user, 'print_sales_purchases') && (
                <ReactToPrint trigger={() => <button>Print</button>} content={() => componentRef.current} />
              )}
              <div className="p-3 max-w-8xl mx-auto" ref={componentRef}>

              <h2 className="text-2xl mb-2 text-center">Sales/Purchase Details</h2>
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
                      <td className="py-2 px-4 text-gray-800">{selectedSP.trn.trn}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">ID </td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.id}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Trade Type </td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.trn.trade_type}</td>
                    </tr>

                    {/* <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Markings </td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.trn.markings_in_packaging}</td>
                    </tr> */}
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Buyer/Seller </td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.prepayment.kyc.name}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Invoice Date </td>
                      <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedSP.invoice_date)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Invoice Number </td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.invoice_number}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Invoice Amount </td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedSP.invoice_amount)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">LC Details </td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.prepayment.lc_number}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Commission Agent </td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.trn.commission_agent}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Commission Value</td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(calculatePFCommissionValue(selectedSP))}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">BL Number </td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.bl_number}</td>
                    </tr>
                    {/* <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">BL Quantity </td>
                      <td className="py-2 px-4 text-gray-800">{format4Dec(selectedSP.bl_qty)}</td>
                    </tr> */}
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">BL Fees</td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedSP.bl_fees)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">BL Collection Cost</td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedSP.bl_collection_cost)}</td>
                    </tr>

                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">BL Date</td>
                      <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedSP.bl_date)}</td>
                    </tr>
                    {/* <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Total Packing Cost </td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedSP.total_packing_cost)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Packaging Supplier</td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.packaging_supplier}</td>
                    </tr> */}
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Logistic Provider</td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.trn.logistic_provider}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Logistic Cost </td>
                      <td className="py-2 px-4 text-gray-800">{format2Dec(selectedSP.logistic_cost)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Logistic Cost Due Date</td>
                      <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedSP.logistic_cost_due_date)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Liner </td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.liner}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">POD</td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.pod}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">POL </td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.pol}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">ETD</td>
                      <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedSP.etd)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">ETA</td>
                      <td className="py-2 px-4 text-gray-800">{dateFormatter(selectedSP.eta)}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Trader Name</td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.trn.trader_name}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Insurance Policy Number</td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.trn.insurance_policy_number}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Status of Shipment</td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.shipment_status}</td>
                    </tr>
                    <tr className="border-b border-gray-200">
                      <td className="py-2 px-4 text-gray-600 font-medium capitalize">Remarks </td>
                      <td className="py-2 px-4 text-gray-800">{selectedSP.remarks}</td>
                    </tr>
                  </tbody>
                </table>
              </div>


              <h3 className="text-lg mt-4 text-center">Products</h3>
              <table className="min-w-full bg-white">
                <thead>
                  <tr>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Product Code</th>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Product Name</th>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">HS Code</th>
                    {/* <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Tolerance</th> */}
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">BL Qty</th>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">BL Qty Unit</th>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Batch Number</th>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Production Date</th>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Product Value</th>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Marking</th>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Total Packing Cost</th>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Packaging Supplier</th>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Logistic</th>
                   
                  </tr>
                </thead>
                <tbody>
                  {selectedSP.sp_product.map(product => (
                    <tr key={product.id}>
                       <td className="py-2 px-4 border-b border-gray-200 text-sm">{product.product_code}</td>
                      <td className="py-2 px-4 border-b border-gray-200 text-sm">{product.productName.name}</td>
                      <td className="py-2 px-4 border-b border-gray-200 text-sm">{product.hs_code}</td>
                      {/* <td className="py-2 px-4 border-b border-gray-200 text-sm">{product.tolerance}</td> */}
                      <td className="py-2 px-4 border-b border-gray-200 text-sm">{format4Dec(product.bl_qty)}</td>
                      <td className="py-2 px-4 border-b border-gray-200 text-sm">{product.trade_qty_unit}</td>
                      <td className="py-2 px-4 border-b border-gray-200 text-sm">{product.batch_number}</td>
                      <td className="py-2 px-4 border-b border-gray-200 text-sm">{product.production_date}</td>
                      <td className="py-2 px-4 border-b border-gray-200 text-sm">{format2Dec(product.bl_value)}</td>
                      <td className="py-2 px-4 border-b border-gray-200 text-sm">{getSPData(selectedSP.trn.trade_products,product.product_code,product.product_name).markings_in_packaging}</td>
                      <td className="py-2 px-4 border-b border-gray-200 text-sm">{format2Dec(getSPData(selectedSP.trn.trade_products,product.product_code,product.product_name).total_packing_cost)}</td>
                      <td className="py-2 px-4 border-b border-gray-200 text-sm">{getSPData(selectedSP.trn.trade_products,product.product_code,product.product_name).supplier?.name || '-'}</td>
                      <td className="py-2 px-4 border-b border-gray-200 text-sm">{format2Dec(product.logistic)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <h3 className="text-lg mt-4 text-center">Other Charges</h3>
              <table className="min-w-full bg-white">
                <thead>
                  <tr>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Name</th>
                    <th className="py-2 px-4 border-b border-gray-200 text-sm font-medium">Charge</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedSP.extraCharges.map((cost, index) =>
                    cost.name &&  ( // Check if both fields exist
                      <tr key={index}>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{cost.name}</td>
                        <td className="py-2 px-4 border-b border-gray-200 text-sm">{format2Dec(cost.charge)}</td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>

              {/* Packing Lists Table */}
              <h3 className="text-lg mt-4 text-center">Documents List</h3>
              {selectedSP.packingLists &&
                    selectedSP.packingLists.map((item, index) =>
                      item.name !== '' && item.packing_list ? (
                        <div key={index}>
                          <p className="text-sm">
                            {index + 1}. <a className="text-blue-800 border px-2 hover:underline" href={item.packing_list.startsWith('http') ? item.packing_list : `${BACKEND_URL}${item.packing_list.startsWith('/') ? '' : '/'}${item.packing_list}`} target="_blank"
                              rel="noopener noreferrer">{item.name}</a>
                          </p>
                        </div>
                      ) : null
                    )}

              {!selectedSP.reviewed && (
                <div className="mt-6 border-t pt-4">
                  <MultiUserSelector 
                    selectedUsers={notifiedUsers} 
                    onChange={setNotifiedUsers} 
                    message={notificationMessage}
                    onMessageChange={setNotificationMessage}
                  />
                </div>
              )}

              {selectedSP.reviewed ? '' :
                    <div className='grid grid-cols-3 gap-4 mt-4 mb-4'>
                      {hasPermission(user, 'approve_sales_purchases') && (
<button onClick={approveSP} className="bg-blue-500 text-white p-2 rounded col-span-3">Approve</button>
)}
                    </div>
                  }
              {/* Notified Users Section */}
              <div className="mt-4 p-4 border-t border-gray-200 bg-gray-50 rounded">
                <h3 className="text-md font-semibold mb-2">Notified Users (Email)</h3>
                {selectedSP?.notified_users_emails?.length > 0 ? (
                  <ul className="list-disc pl-5">
                    {selectedSP.notified_users_emails.map((email, idx) => (
                      <li key={idx} className="text-sm text-gray-700">{email}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-gray-500">No users have been notified for this record.</p>
                )}
              </div>
            </div>
          </div>
          </div>
        )}
      
      </Modal>
    </>

  )
}

export default SalesPurchases