import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { MerchantStatusBanner } from './components/merchant/MerchantStatusBanner';
import { StaffGate } from './components/portal/StaffGate';
import { AccountPage } from './pages/AccountPage';
import { CartPage } from './pages/CartPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { CustomerOrderPage } from './pages/CustomerOrderPage';
import { MerchantFinance } from './pages/MerchantFinance';
import { MerchantOrderDetail } from './pages/MerchantOrderDetail';
import { MerchantOrders } from './pages/MerchantOrders';
import { MerchantAnalytics } from './pages/MerchantAnalytics';
import { MerchantCustomerDetail } from './pages/MerchantCustomerDetail';
import { MerchantCustomers } from './pages/MerchantCustomers';
import { MerchantMessages } from './pages/MerchantMessages';
import { MerchantNotifications } from './pages/MerchantNotifications';
import { MerchantOverview } from './pages/MerchantOverview';
import { MerchantReviews } from './pages/MerchantReviews';
import { MerchantPromotions } from './pages/MerchantPromotions';
import { MerchantHelp } from './pages/MerchantHelp';
import { MerchantSupportCase } from './pages/MerchantSupportCase';
import { AdminSupport, AdminSupportCase } from './pages/admin/AdminSupport';
import { AdminTeam } from './pages/admin/AdminTeam';
import { AdminChat, AdminChats } from './pages/admin/AdminChats';
import { AdminRefunds } from './pages/admin/AdminRefunds';
import { AdminOrder, AdminOrders } from './pages/admin/AdminOrders';
import { AdminPayments } from './pages/admin/AdminPayments';
import { AdminCommission } from './pages/admin/AdminCommission';
import { AdminPayouts } from './pages/admin/AdminPayouts';
import { AdminCustomer, AdminCustomers } from './pages/admin/AdminCustomers';
import { MerchantSettings } from './pages/MerchantSettings';
import { MerchantShipments } from './pages/MerchantShipments';
import { StaffInviteAccept } from './pages/StaffInviteAccept';
import { MerchantProductEditor } from './pages/MerchantProductEditor';
import { MerchantProducts } from './pages/MerchantProducts';
import { ProductPage } from './pages/ProductPage';
import { SearchPage } from './pages/SearchPage';
import { SellerLanding } from './pages/seller/SellerLanding';
import { SellerSignup } from './pages/seller/SellerSignup';
import { StaffLogin } from './pages/StaffLogin';
import { StaffResetPassword } from './pages/StaffResetPassword';
import { Storefront } from './pages/Storefront';
import { AdminAudit } from './pages/admin/AdminAudit';
import { AdminMerchantReview } from './pages/admin/AdminMerchantReview';
import { AdminMerchants } from './pages/admin/AdminMerchants';
import { AdminModeration } from './pages/admin/AdminModeration';
import { AdminReviews } from './pages/admin/AdminReviews';
import { AdminReview } from './pages/admin/AdminReview';
import { AuthProvider, useAuth } from './state/AuthStore';
import { RouteTitle } from './components/RouteTitle';
import { PrivacyPage } from './pages/legal/PrivacyPage';
import { TermsPage } from './pages/legal/TermsPage';
import { CartProvider } from './state/CartStore';
import { MerchantProductsProvider } from './state/MerchantProductsStore';

/** Seller Centre: merchants only; listings are loaded once for the products screens. */
function MerchantArea() {
  return (
    <StaffGate role="MERCHANT">
      <MerchantProductsProvider>
        <MerchantStatusBanner />
        <Outlet />
      </MerchantProductsProvider>
    </StaffGate>);

}

function AdminArea() {
  return (
    <StaffGate role={['ADMIN', 'SUPPORT']}>
      <Outlet />
    </StaffGate>);

}

/** Support agents use the support pages only; everything else in the admin portal is for administrators. */
function AdminOnly() {
  const auth = useAuth();
  return auth.user?.roles.includes('ADMIN') ? <Outlet /> : <Navigate to="/admin/support" replace />;
}

// Route map — three surfaces from PRD §17.2, all on the one API (backend/):
//   /            customer storefront
//   /merchant/*  merchant portal (Seller Centre)
//   /admin/*     administrator portal
export function App() {
  return (
    <BrowserRouter>
      <RouteTitle />
      <AuthProvider>
        <CartProvider>
          <Routes>
            <Route path="/" element={<Storefront />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/product/:id" element={<ProductPage />} />
            <Route path="/cart" element={<CartPage />} />
            <Route path="/checkout" element={<CheckoutPage />} />
            <Route path="/orders/:ref" element={<CustomerOrderPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="/staff/login" element={<StaffLogin />} />
            <Route path="/staff/reset" element={<StaffResetPassword />} />
            <Route path="/staff/invite/:token" element={<StaffInviteAccept />} />
            <Route path="/staff/join/:token" element={<StaffInviteAccept kind="platform" />} />
            <Route path="/sell" element={<SellerLanding />} />
            <Route path="/sell/start" element={<SellerSignup />} />

            <Route path="/merchant" element={<MerchantArea />}>
              <Route index element={<Navigate to="/merchant/overview" replace />} />
              <Route path="overview" element={<MerchantOverview />} />
              <Route path="settings" element={<MerchantSettings />} />
              <Route path="customers" element={<MerchantCustomers />} />
              <Route path="shipments" element={<MerchantShipments />} />
              <Route path="notifications" element={<MerchantNotifications />} />
              <Route path="messages" element={<MerchantMessages />} />
              <Route path="analytics" element={<MerchantAnalytics />} />
              <Route path="reviews" element={<MerchantReviews />} />
              <Route path="promotions" element={<MerchantPromotions />} />
              <Route path="help" element={<MerchantHelp />} />
              <Route path="help/cases/:ref" element={<MerchantSupportCase />} />
              <Route path="customers/:id" element={<MerchantCustomerDetail />} />
              <Route path="products" element={<MerchantProducts />} />
              <Route path="products/new" element={<MerchantProductEditor />} />
              <Route path="products/:id/edit" element={<MerchantProductEditor />} />
              <Route path="orders" element={<MerchantOrders />} />
              <Route path="orders/:id" element={<MerchantOrderDetail />} />
              <Route path="finance" element={<MerchantFinance />} />
            </Route>

            <Route path="/admin" element={<AdminArea />}>
              <Route path="support" element={<AdminSupport />} />
              <Route path="support/:ref" element={<AdminSupportCase />} />
              <Route path="chats" element={<AdminChats />} />
              <Route path="chats/:id" element={<AdminChat />} />
              <Route path="orders" element={<AdminOrders />} />
              <Route path="orders/:ref" element={<AdminOrder />} />
              <Route element={<AdminOnly />}>
                <Route path="refunds" element={<AdminRefunds />} />
                <Route path="payments" element={<AdminPayments />} />
                <Route path="commission" element={<AdminCommission />} />
                <Route path="payouts" element={<AdminPayouts />} />
                <Route path="customers" element={<AdminCustomers />} />
                <Route path="customers/:id" element={<AdminCustomer />} />
                <Route index element={<Navigate to="/admin/moderation" replace />} />
                <Route path="moderation" element={<AdminModeration />} />
                <Route path="moderation/:id" element={<AdminReview />} />
                <Route path="merchants" element={<AdminMerchants />} />
                <Route path="reviews" element={<AdminReviews />} />
                <Route path="merchants/:id" element={<AdminMerchantReview />} />
                <Route path="audit" element={<AdminAudit />} />
                <Route path="team" element={<AdminTeam />} />
              </Route>
            </Route>

            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </CartProvider>
      </AuthProvider>
    </BrowserRouter>);

}
