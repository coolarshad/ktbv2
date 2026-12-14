import NavBar from "../components/NavBar"
import React, { useEffect, useState, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { hasPermission } from '../utils';
import Pagination from '../components/Pagination';
import PLTable from "../components/PLTable.jsx"
import { useNavigate } from 'react-router-dom';
import axios from '../axiosConfig';
import FilterComponent from "../components/FilterComponent";
import { BASE_URL } from '../utils';
import ReactToPrint from 'react-to-print';
import Modal from '../components/Modal';
import { dateFormatter } from "../dateUtils.jsx";
import Loading from '../components/Loading';

function PL() {
  const navigate = useNavigate();
  const componentRef = useRef();
  const { user } = useAuth();

  const [plData, setPLData] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedPL, setSelectedPL] = useState(null);

  const fetchPLData = async () => {
    try {
      const response = await axios.get(`/trademgt/profitloss/?page=${currentPage}`);
      if (response.data && response.data.results) {
        setPLData(response.data.results);
        setTotalItems(response.data.count);
      } else {
        setPLData(response.data || []);
        setTotalItems(response.data ? response.data.length : 0);
      }
    } catch (error) {
      setError('Failed to fetch PL data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPLData();
  }, [currentPage]);

  const handleAddPLClick = () => {
    navigate('/pl-form');
  };



  const handleViewClick = async (id) => {
    try {
      const response = await axios.get(`/trademgt/profitloss/${id}/`);
      setSelectedPL(response.data);
      setIsModalOpen(true);
    } catch (error) {
      console.error('Error fetching P&L details:', error);
    }
  };


  const handleDelete = async (id) => {
    const confirmed = window.confirm('Are you sure you want to delete this P&L?');
    if (confirmed) {
      try {
        await axios.delete(`/trademgt/profitloss/${id}/`);
        setPLData(plData.filter(data => data.id !== id));
        alert('P&L deleted successfully.');
      } catch (error) {
        console.error('Error deleting P&L:', error);
        alert(error.response?.data?.error || error.response?.data?.detail || 'Failed to delete P&L.');
      }
    }
  };

  const handleFilter = (filters, isPageChange = false) => {
    if (filters && filters.results) {
      setPLData(filters.results);
      setTotalItems(filters.count);
    } else {
      setPLData(filters || []);
      setTotalItems(filters ? filters.length : 0);
    }
    if (!isPageChange) {
      setCurrentPage(1);
    }
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setSelectedPL(null);
  };


  const sumPackingCost = (sp) => {
    return sp?.trn?.trade_products?.reduce((acc, item) => acc + (parseFloat(item.total_packing_cost) || 0), 0) || 0;
  };
  const sumOtherCharges = (sp) => {
    return sp?.sp_extra_charges?.reduce((acc, item) => acc + (parseFloat(item.charge) || 0), 0) || 0;
  };
  const sumPFCharges = (pf) => {
    return pf?.pf_charges?.reduce((acc, item) => acc + (parseFloat(item.charge) || 0), 0) || 0;
  };
  const sumBLQty = (sp) => {
    return sp?.sp_product?.reduce((acc, item) => acc + (parseFloat(item.bl_qty) || 0), 0) || 0;
  };

  // const sumTotal=(packing_cost,invoice_amount,commission_value,bl_value,bl_fees,bl_collection_cost,other_charges,logistic_cost,pf_charges)=>{
  //   return 0;
  // }
  const sumTotal = (...args) => {
    return args.reduce((acc, value) => acc + (parseFloat(value) || 0), 0);
  };


  const salesData = [
    { field: 'Product Code', value: 'P12345' },
    { field: 'Product Name', value: 'Widget A' },
    { field: 'Trade Qty', value: '1000' },
    { field: 'Trade Unit', value: 'Pieces' },
    { field: 'Rate in USD', value: '5.00' },
    { field: 'Commission Rate', value: '10%' },
    { field: 'Packaging Supplier', value: 'Supplier X' },
    // { field: 'BL Quantity', value: '950' },
  ];

  const purchaseData = [
    { field: 'Product Code', value: 'P67890' },
    { field: 'Product Name', value: 'Widget B' },
    { field: 'Trade Qty', value: '500' },
    { field: 'Trade Unit', value: 'Pieces' },
    { field: 'Rate in USD', value: '4.50' },
    { field: 'Commission Rate', value: '8%' },
    { field: 'Packaging Supplier', value: 'Supplier Y' },
    // { field: 'BL Quantity', value: '480' },
  ];

  const findTrade = (sp, row) => {
    return sp?.trn?.trade_products?.find((trade) => trade.product_code == row.product_code && trade.product_name == row.product_name && trade.hs_code == row.hs_code)
  }

  const sumLogistic = (sp) =>
    sp?.sp_product?.reduce((acc, row) => acc + (parseFloat(row.logistic) || 0), 0) || 0;

  // Pair each sales product row with its purchase product row and work out its profit.
  // Profit logic is unchanged from the previous per-product Profit/Loss cards.
  const buildProductPLRows = (sales_data, purchase_data) => {
    const num = (v) => parseFloat(v) || 0;
    const salesSP = sales_data?.sp;
    const purchaseSP = purchase_data?.sp;
    const salesRows = salesSP?.sp_product || [];
    const purchaseRows = purchaseSP?.sp_product || [];
    if (!salesSP && !purchaseSP) return [];

    const rowValue = (row) => num(row.bl_qty) * num(row.rate_in_usd);
    const rowCommission = (sp, row) => num(row.bl_qty) * num(findTrade(sp, row)?.commission_rate);

    // Share of an S&P invoice that belongs to one row: by row value, falling back to BL qty
    const invoiceShare = (sp, rows, row) => {
      const totalValue = rows.reduce((acc, r) => acc + rowValue(r), 0);
      if (totalValue > 0) return num(sp.invoice_amount) * rowValue(row) / totalValue;
      const totalQty = rows.reduce((acc, r) => acc + num(r.bl_qty), 0);
      return totalQty > 0 ? num(sp.invoice_amount) * num(row.bl_qty) / totalQty : 0;
    };

    // Same components as calculatePTotal / calculateSTotal, minus commission,
    // which is charged per product row instead
    const purchaseSharedCost = (pf) =>
      sumPackingCost(pf.sp) +
      num(pf.sp.bl_fees) +
      num(pf.sp.bl_collection_cost) +
      sumOtherCharges(pf.sp) +
      num(pf.sp.logistic_cost) +
      sumPFCharges(pf);
    const salesSharedCost = (pf) => sumOtherCharges(pf.sp) + sumPFCharges(pf);
    const canCalculate = !!salesSP && !!purchaseSP;
    const totalSharedCost = canCalculate ? salesSharedCost(sales_data) + purchaseSharedCost(purchase_data) : 0;
    const totalSalesQty = sumBLQty(salesSP);

    // Match purchase row by product, falling back to the same position
    const matchPurchaseRow = (salesRow, index) =>
      purchaseRows.find((r) => r.product_code && r.product_code === salesRow.product_code) ||
      purchaseRows.find((r) => r.product_name && r.product_name === salesRow.product_name) ||
      purchaseRows[index];

    const usedPurchaseRows = new Set();
    const rows = salesRows.map((salesRow, index) => {
      const purchaseRow = canCalculate ? matchPurchaseRow(salesRow, index) : undefined;
      if (!purchaseRow) return { salesRow, purchaseRow: null, gross: null, perUnit: null };
      usedPurchaseRows.add(purchaseRow);

      const qtyShare = totalSalesQty > 0 ? num(salesRow.bl_qty) / totalSalesQty : 0;
      const salesIncome = invoiceShare(salesSP, salesRows, salesRow);
      const purchaseCost = invoiceShare(purchaseSP, purchaseRows, purchaseRow);
      const expense =
        rowCommission(salesSP, salesRow) +
        rowCommission(purchaseSP, purchaseRow) +
        totalSharedCost * qtyShare;
      const gross = salesIncome - purchaseCost - expense;
      const perUnit = num(salesRow.bl_qty) ? gross / num(salesRow.bl_qty) : 0;
      return { salesRow, purchaseRow, gross, perUnit };
    });

    // Purchase products that no sales product matched are still listed
    purchaseRows
      .filter((r) => !usedPurchaseRows.has(r))
      .forEach((purchaseRow) => rows.push({ salesRow: null, purchaseRow, gross: null, perUnit: null }));

    return rows;
  };

  const ProductPLTable = ({ sales_data, purchase_data }) => {
    const rows = buildProductPLRows(sales_data, purchase_data);
    const cell = "py-2 px-4 border-t text-sm border-gray-200";
    const head = "py-2 px-4 text-left text-gray-700 font-semibold";
    const productCells = (row) =>
      row ? (
        <>
          <td className={cell}>{row.productName?.name}</td>
          <td className={cell}>{row.bl_qty}</td>
          <td className={cell}>{row.trade_qty_unit}</td>
          <td className={`${cell} border-r`}>{row.rate_in_usd}</td>
        </>
      ) : (
        <>
          <td className={cell}>-</td>
          <td className={cell}>-</td>
          <td className={cell}>-</td>
          <td className={`${cell} border-r`}>-</td>
        </>
      );

    return (
      <div className="overflow-x-auto">
        <table className="min-w-full bg-white border border-gray-200 rounded-lg shadow-sm">
          <thead className="border-b border-gray-200">
            <tr className="bg-gray-300">
              <th className={`${head} border`} colSpan="4">Purchase Products</th>
              <th className={`${head} border`} colSpan="4">Sales Products</th>
              <th className={`${head} border`} colSpan="2">Profit/Loss</th>
            </tr>
            <tr>
              <th className={head}>Product Name</th>
              <th className={head}>BL Qty</th>
              <th className={head}>Trade Unit</th>
              <th className={`${head} border-r border-gray-200`}>Rate in USD</th>
              <th className={head}>Product Name</th>
              <th className={head}>BL Qty</th>
              <th className={head}>Trade Unit</th>
              <th className={`${head} border-r border-gray-200`}>Rate in USD</th>
              <th className={head}>Profit per Product</th>
              <th className={head}>Profit per Unit</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td className={`${cell} text-center`} colSpan="10">No products</td>
              </tr>
            ) : (
              rows.map((r, index) => (
                <tr key={index}>
                  {productCells(r.purchaseRow)}
                  {productCells(r.salesRow)}
                  <td className={cell}>{r.gross === null ? '-' : r.gross.toFixed(2)}</td>
                  <td className={cell}>{r.perUnit === null ? '-' : r.perUnit.toFixed(2)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    );
  };

  const fieldOptions = [
    { value: 'sales_trn__trn__trn', label: 'Sales TRN' },  // Trade TRN field in PreSalePurchase filter
    { value: 'purchase_trn__trn__trn', label: 'Purchase TRN' },
    { value: 'remarks', label: 'Remarks' },
  ];

  const calculateTotalCommission = (items, sp, findTrade) => {
    if (!items || !Array.isArray(items)) return 0;

    return items.reduce((total, item) => {
      const qty = parseFloat(item.bl_qty) || 0;
      const trade = findTrade(sp, item);
      const rate = parseFloat(trade?.commission_rate) || 0;
      return total + (qty * rate);
    }, 0);
  };

  const calculatePTotal = (pf) => {
    if (!pf || !pf.sp) return 0; // Handle undefined or null SP
    return parseFloat(
      (sumPackingCost(pf.sp) || 0) +
      (calculateTotalCommission(pf.sp.sp_product, pf.sp, findTrade) || 0)+
      (parseFloat(pf.sp.bl_fees) || 0) +
      (parseFloat(pf.sp.bl_collection_cost) || 0) +
      (sumOtherCharges(pf.sp) || 0) +
      (parseFloat(pf.sp.logistic_cost) || 0) +
      (sumPFCharges(pf) || 0)
    );
  };
   const calculateSTotal = (pf) => {
    if (!pf || !pf.sp) return 0; // Handle undefined or null SP
    return parseFloat(
      // (sumPackingCost(pf.sp) || 0) +
      (calculateTotalCommission(pf.sp.sp_product, pf.sp, findTrade) || 0) +
      // (parseFloat(pf.sp.bl_fees) || 0) +
      // (parseFloat(pf.sp.bl_collection_cost) || 0)+
      (sumOtherCharges(pf.sp) || 0) +
      // (parseFloat(pf.sp.logistic_cost) || 0) +
      (sumPFCharges(pf) || 0)
    );
  };

  // Calculate gross profit
  const calculateGrossProfit = (salesPF, purchasePF) => {
    if (!salesPF || !purchasePF) return 0; // Handle undefined salesPF or purchasePF
    const salesTotal = parseFloat(salesPF.sp?.invoice_amount || 0);
    const purchaseTotal = parseFloat(purchasePF.sp?.invoice_amount || 0);
    const totalExpense = calculatePTotal(purchasePF) + calculateSTotal(salesPF);
    return salesTotal - purchaseTotal - totalExpense;
  };

  const calculateProfitPerMT = (salesPF, purchasePF) => {
    const grossProfit = calculateGrossProfit(salesPF, purchasePF) || 0; // Default to 0 if undefined or NaN
    const totalBLQty = sumBLQty(salesPF?.sp) || 1; // Default to 1 to avoid division by zero
    const profitPerMT = parseFloat(grossProfit) / parseFloat(totalBLQty); // Ensure valid division
    return isNaN(profitPerMT) ? "0.00" : profitPerMT.toFixed(2); // Handle NaN gracefully
  };



  if (loading) return <Loading />;
  if (error) return <p>{error}</p>;

  const currentItems = plData || [];
  const paginate = (pageNumber) => setCurrentPage(pageNumber);




  return (

    <>

      <div className="w-full h-full rounded bg-slate-200  p-3	">
        <div className="sticky top-0 z-20 bg-slate-200 pt-1 pb-1">
          <p className="text-xl">P&L Account Details</p>
          {hasPermission(user, 'create_pl') && (
            <button
              onClick={handleAddPLClick}
              className="bg-blue-500 text-white px-3 py-1 rounded"
            >
              +
            </button>
          )}
          <div>
            <FilterComponent onFilter={handleFilter} apiEndpoint={'/trademgt/profitloss'}
              fieldOptions={fieldOptions} downloadUrl="/excel/export/pl/" fileName="Profit_Loss_export" currentPage={currentPage}
            />
          </div>
        </div>
        <div className=" rounded p-2">

          <PLTable data={currentItems} onDelete={handleDelete} onView={handleViewClick} basePerm="pl" />
          <Pagination itemsPerPage={15} totalItems={totalItems} paginate={paginate} currentPage={currentPage} />
        </div>
      </div>


      <Modal isOpen={isModalOpen} onClose={closeModal}>
        {selectedPL && (
          <div className="fixed inset-0 bg-gray-800 bg-opacity-75 flex items-center justify-center">
            <div className="bg-white w-3/4 h-3/4 p-4 overflow-auto">
              <button onClick={closeModal} className="float-right text-red-500">Close</button>
              {hasPermission(user, 'print_pl') && (
                <ReactToPrint trigger={() => <button>Print</button>} content={() => componentRef.current} />
              )}
              <div className="p-4 max-w-7xl mx-auto" ref={componentRef}>

                <h2 className="text-2xl mb-2 text-center">P&L Details</h2>
                <hr className='mb-2' />

                <div className="overflow-x-auto">
                  <table className="min-w-full bg-white border border-gray-200 rounded-lg shadow-sm">
                    <thead className="border-b border-gray-200">
                      <tr className="bg-gray-300">
                        <th className="py-2 px-4 text-left text-white-700 font-semibold border" colSpan="2">Sales</th>
                        <th className="py-2 px-4 text-left text-gray-700 font-semibold border" colSpan="2">Purchase</th>
                      </tr>
                      <tr>
                        <th className="py-2 px-4 text-left text-gray-700 font-semibold">Field</th>
                        <th className="py-2 px-4 text-left text-gray-700 font-semibold">Value</th>
                        <th className="py-2 px-4 text-left text-gray-700 font-semibold">Field</th>
                        <th className="py-2 px-4 text-left text-gray-700 font-semibold">Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {/* Example Row */}
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Company</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.trn?.companyName?.name}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Company</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.trn?.companyName?.name}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Trade Reference Date</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{dateFormatter(selectedPL.salesPF?.sp?.trn?.trd)}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Trade Reference Date</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{dateFormatter(selectedPL.purchasePF?.sp?.trn?.trd)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Trade Reference Number</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.trn?.trn}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Trade Reference Number</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.trn?.trn}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">S&P ID</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.id}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">S&P ID</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.id}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Trader Name </td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.trn?.trader_name}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Trader Name </td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.trn?.trader_name}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Insurance policy number</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.trn?.insurance_policy_number}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Insurance policy number</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.trn?.insurance_policy_number}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Customer Company Name in Full Detail </td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.trn?.customer?.name}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Customer Company Name in Full Detail </td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.trn?.customer?.name}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Commission Agent</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.trn?.commission_agent}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Commission Agent</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.trn?.commission_agent}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Logistic Provider</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.trn?.logistic_provider}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Logistic Provider</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.trn?.logistic_provider}</td>
                      </tr>
                      {/* <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Logistic Cost</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{sumLogistic(selectedPL.salesPF?.sp).toFixed(2)}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Logistic Cost</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{sumLogistic(selectedPL.purchasePF?.sp).toFixed(2)}</td>
                      </tr> */}
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Logistic Cost</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp.logistic_cost.toFixed(2)}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Logistic Cost</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp.logistic_cost.toFixed(2)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Total Packing cost(Sum)</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{sumPackingCost(selectedPL.salesPF?.sp)}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Total Packing cost(Sum)</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{sumPackingCost(selectedPL.purchasePF?.sp)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Invoice Date</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{dateFormatter(selectedPL.salesPF?.sp?.invoice_date)}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Invoice Date</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{dateFormatter(selectedPL.purchasePF?.sp?.invoice_date)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Invoice Number</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.invoice_number}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Invoice Number</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.invoice_number}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Invoice Amount</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.invoice_amount}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Invoice Amount</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.invoice_amount}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">COMMISSION VALUE</td>
                        {/* <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF.sp.trn.commission_value}</td> */}
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{calculateTotalCommission(selectedPL.salesPF?.sp?.sp_product, selectedPL.salesPF?.sp, findTrade)}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">COMMISSION VALUE</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{calculateTotalCommission(selectedPL.purchasePF?.sp?.sp_product, selectedPL.purchasePF?.sp, findTrade)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">BL Number</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.bl_number}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">BL Number</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.bl_number}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">BL FEES</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.bl_fees}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">BL FEES</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.bl_fees}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">BL COLLECTION COST</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.bl_collection_cost}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">BL COLLECTION COST</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF?.sp?.bl_collection_cost}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">OTHER CHARGES</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{sumOtherCharges(selectedPL.salesPF?.sp)}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">OTHER CHARGES</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{sumOtherCharges(selectedPL.purchasePF?.sp)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">BL Date</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{dateFormatter(selectedPL.salesPF?.sp?.bl_date)}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">BL Date</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{dateFormatter(selectedPL.purchasePF?.sp?.bl_date)}</td>
                      </tr>
                      {/* <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Logitics Cost</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF.sp.logistic_cost}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Logitics Cost</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.purchasePF.sp.logistic_cost}</td>
                      </tr> */}
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">CHARGES P & F </td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{sumPFCharges(selectedPL.salesPF)}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">CHARGES P & F </td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{sumPFCharges(selectedPL.purchasePF)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Total Income</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">{selectedPL.salesPF?.sp?.invoice_amount}</td>
                        <td className="py-2 px-4 border-t text-sm border-gray-200">Total Expense</td>
                        {/* <td className="py-2 px-4 border-t text-sm border-gray-200">{sumTotal(sumPackingCost(selectedPL.purchasePF.sp),sumPackingCost(selectedPL.salesPF.sp),selectedPL.purchasePF.sp.invoice_amount,calculateTotalCommission(selectedPL.purchasePF.sp.sp_product, selectedPL.purchasePF.sp, findTrade),calculateTotalCommission(selectedPL.salesPF.sp.sp_product, selectedPL.salesPF.sp, findTrade),0,selectedPL.purchasePF.sp.bl_fees,selectedPL.salesPF.sp.bl_fees,selectedPL.purchasePF.sp.bl_collection_cost,selectedPL.salesPF.sp.bl_collection_cost,sumOtherCharges(selectedPL.purchasePF.sp),sumOtherCharges(selectedPL.salesPF.sp),selectedPL.purchasePF.sp.logistic_cost,selectedPL.salesPF.sp.logistic_cost,sumPFCharges(selectedPL.purchasePF),sumPFCharges(selectedPL.salesPF))}</td> */}
                        {/* <td className="py-2 px-4 border-t text-sm border-gray-200">
                          {sumTotal(
                            selectedPL.purchasePF?.sp?.invoice_amount,
                            calculateTotalCommission(selectedPL.purchasePF?.sp?.sp_product, selectedPL.purchasePF?.sp, findTrade),
                            calculateTotalCommission(selectedPL.salesPF?.sp?.sp_product, selectedPL.salesPF?.sp, findTrade),
                            selectedPL.purchasePF?.sp?.bl_fees,
                            selectedPL.salesPF?.sp?.bl_fees,
                            selectedPL.purchasePF?.sp?.bl_collection_cost,
                            selectedPL.salesPF?.sp?.bl_collection_cost,
                            sumOtherCharges(selectedPL.purchasePF?.sp),
                            sumOtherCharges(selectedPL.salesPF?.sp),
                            sumPFCharges(selectedPL.purchasePF),
                            sumPFCharges(selectedPL.salesPF),
                            sumLogistic(selectedPL.salesPF?.sp),
                            sumLogistic(selectedPL.purchasePF?.sp),
                            sumPackingCost(selectedPL.salesPF?.sp),
                            sumPackingCost(selectedPL.purchasePF?.sp),

                          )}
                        </td> */}
                        <td className="py-2 px-4 border-t text-sm border-gray-200">
                          {(
                            (parseFloat(selectedPL.purchasePF?.sp?.invoice_amount) || 0) +
                            calculatePTotal(selectedPL.purchasePF) +
                            calculateSTotal(selectedPL.salesPF)
                          ).toFixed(2)}
                        </td>

                      </tr>
                    </tbody>

                  </table>

                  <div className="p-4">
                    <ProductPLTable sales_data={selectedPL.salesPF} purchase_data={selectedPL.purchasePF} />
                  </div>

                  <div className="p-4 text-center mb-4">
                    <p>PROFIT: {calculateGrossProfit(selectedPL.salesPF, selectedPL.purchasePF).toFixed(2)}</p>
                    {/* <p>PROFIT PMT: {calculateProfitPerMT(selectedPL.salesPF, selectedPL.purchasePF)}</p> */}

                    {/* <p>GROSS PROFIT: {parseFloat(sumTotal(sumPackingCost(selectedPL.salesPF.sp), selectedPL.salesPF.sp.invoice_amount, selectedPL.salesPF.sp.trn.commission_value, 0, selectedPL.salesPF.sp.bl_fees, selectedPL.salesPF.sp.bl_collection_cost, sumOtherCharges(selectedPL.salesPF.sp), selectedPL.salesPF.sp.logistic_cost, sumPFCharges(selectedPL.salesPF))) - parseFloat(sumTotal(sumPackingCost(selectedPL.purchasePF.sp), selectedPL.purchasePF.sp.invoice_amount, selectedPL.purchasePF.sp.trn.commission_value, 0, selectedPL.purchasePF.sp.bl_fees, selectedPL.purchasePF.sp.bl_collection_cost, sumOtherCharges(selectedPL.purchasePF.sp), selectedPL.purchasePF.sp.logistic_cost, sumPFCharges(selectedPL.purchasePF)))}</p>
                    <p>PROFIT PMT: {
                    (parseFloat(sumTotal(sumPackingCost(selectedPL.salesPF.sp), selectedPL.salesPF.sp.invoice_amount, selectedPL.salesPF.sp.trn.commission_value, 0, selectedPL.salesPF.sp.bl_fees, selectedPL.salesPF.sp.bl_collection_cost, sumOtherCharges(selectedPL.salesPF.sp), selectedPL.salesPF.sp.logistic_cost, sumPFCharges(selectedPL.salesPF))) - parseFloat(sumTotal(sumPackingCost(selectedPL.purchasePF.sp), selectedPL.purchasePF.sp.invoice_amount, selectedPL.purchasePF.sp.trn.commission_value, 0, selectedPL.purchasePF.sp.bl_fees, selectedPL.purchasePF.sp.bl_collection_cost, sumOtherCharges(selectedPL.purchasePF.sp), selectedPL.purchasePF.sp.logistic_cost, sumPFCharges(selectedPL.purchasePF)))) > 0 ? ((parseFloat(sumTotal(sumPackingCost(selectedPL.salesPF.sp), selectedPL.salesPF.sp.invoice_amount, selectedPL.salesPF.sp.trn.commission_value, 0, selectedPL.salesPF.sp.bl_fees, selectedPL.salesPF.sp.bl_collection_cost, sumOtherCharges(selectedPL.salesPF.sp), selectedPL.salesPF.sp.logistic_cost, sumPFCharges(selectedPL.salesPF))) - parseFloat(sumTotal(sumPackingCost(selectedPL.purchasePF.sp), selectedPL.purchasePF.sp.invoice_amount, selectedPL.purchasePF.sp.trn.commission_value, 0, selectedPL.purchasePF.sp.bl_fees, selectedPL.purchasePF.sp.bl_collection_cost, sumOtherCharges(selectedPL.purchasePF.sp), selectedPL.purchasePF.sp.logistic_cost, sumPFCharges(selectedPL.purchasePF)))) / sumBLQty(selectedPL.salesPF.sp)).toFixed(2) : 0
                    }</p> */}
                  </div>
                </div>


              </div>
            </div>
          </div>
        )}
      </Modal>

    </>

  )
}

export default PL