import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { MerchantStatusBanner } from './components/merchant/MerchantStatusBanner';
import { StaffGate } from './components/portal/StaffGate';
import { AccountPage } from './pages/AccountPage';
import { CartPage } from './pages/CartPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { CustomerOrderPage } from './pages/CustomerOrderPage';
import { ProductPage } from './pages/ProductPage';
import { SearchPage } from './pages/SearchPage';
import { Storefront } from './pages/Storefront';
import { AuthProvider, useAuth } from './state/AuthStore';
import { RouteTitle } from './components/RouteTitle';
import { StorePage } from './pages/StorePage';
import { CustomerHelpCase } from './pages/CustomerHelpCase';
import { CartProvider } from './state/CartStore';
import { MerchantProductsProvider } from './state/MerchantProductsStore';

// Seller Centre, admin and seller sign-up load only when opened, so shoppers download less.
const MerchantFinance = lazy(() => import('./pages/MerchantFinance').then((m) => ({ default: m.MerchantFinance })));
const MerchantOrderDetail = lazy(() => import('./pages/MerchantOrderDetail').then((m) => ({ default: m.MerchantOrderDetail })));
const MerchantOrders = lazy(() => import('./pages/MerchantOrders').then((m) => ({ default: m.MerchantOrders })));
const MerchantAnalytics = lazy(() => import('./pages/MerchantAnalytics').then((m) => ({ default: m.MerchantAnalytics })));
const MerchantCustomerDetail = lazy(() => import('./pages/MerchantCustomerDetail').then((m) => ({ default: m.MerchantCustomerDetail })));
const MerchantCustomers = lazy(() => import('./pages/MerchantCustomers').then((m) => ({ default: m.MerchantCustomers })));
const MerchantMessages = lazy(() => import('./pages/MerchantMessages').then((m) => ({ default: m.MerchantMessages })));
const MerchantNotifications = lazy(() => import('./pages/MerchantNotifications').then((m) => ({ default: m.MerchantNotifications })));
const MerchantOverview = lazy(() => import('./pages/MerchantOverview').then((m) => ({ default: m.MerchantOverview })));
const MerchantReviews = lazy(() => import('./pages/MerchantReviews').then((m) => ({ default: m.MerchantReviews })));
const MerchantPromotions = lazy(() => import('./pages/MerchantPromotions').then((m) => ({ default: m.MerchantPromotions })));
const MerchantHelp = lazy(() => import('./pages/MerchantHelp').then((m) => ({ default: m.MerchantHelp })));
const MerchantSupportCase = lazy(() => import('./pages/MerchantSupportCase').then((m) => ({ default: m.MerchantSupportCase })));
const AdminSupport = lazy(() => import('./pages/admin/AdminSupport').then((m) => ({ default: m.AdminSupport })));
const AdminSupportCase = lazy(() => import('./pages/admin/AdminSupport').then((m) => ({ default: m.AdminSupportCase })));
const AdminTeam = lazy(() => import('./pages/admin/AdminTeam').then((m) => ({ default: m.AdminTeam })));
const AdminChat = lazy(() => import('./pages/admin/AdminChats').then((m) => ({ default: m.AdminChat })));
const AdminChats = lazy(() => import('./pages/admin/AdminChats').then((m) => ({ default: m.AdminChats })));
const AdminRefunds = lazy(() => import('./pages/admin/AdminRefunds').then((m) => ({ default: m.AdminRefunds })));
const AdminOrder = lazy(() => import('./pages/admin/AdminOrders').then((m) => ({ default: m.AdminOrder })));
const AdminOrders = lazy(() => import('./pages/admin/AdminOrders').then((m) => ({ default: m.AdminOrders })));
const AdminPayments = lazy(() => import('./pages/admin/AdminPayments').then((m) => ({ default: m.AdminPayments })));
const AdminCommission = lazy(() => import('./pages/admin/AdminCommission').then((m) => ({ default: m.AdminCommission })));
const AdminPayouts = lazy(() => import('./pages/admin/AdminPayouts').then((m) => ({ default: m.AdminPayouts })));
const AdminCustomer = lazy(() => import('./pages/admin/AdminCustomers').then((m) => ({ default: m.AdminCustomer })));
const AdminCustomers = lazy(() => import('./pages/admin/AdminCustomers').then((m) => ({ default: m.AdminCustomers })));
const MerchantSettings = lazy(() => import('./pages/MerchantSettings').then((m) => ({ default: m.MerchantSettings })));
const MerchantShipments = lazy(() => import('./pages/MerchantShipments').then((m) => ({ default: m.MerchantShipments })));
const StaffInviteAccept = lazy(() => import('./pages/StaffInviteAccept').then((m) => ({ default: m.StaffInviteAccept })));
const MerchantProductEditor = lazy(() => import('./pages/MerchantProductEditor').then((m) => ({ default: m.MerchantProductEditor })));
const MerchantProducts = lazy(() => import('./pages/MerchantProducts').then((m) => ({ default: m.MerchantProducts })));
const SellerLanding = lazy(() => import('./pages/seller/SellerLanding').then((m) => ({ default: m.SellerLanding })));
const GetStartedPage = lazy(() => import('./pages/GetStartedPage').then((m) => ({ default: m.GetStartedPage })));
const SellerSignup = lazy(() => import('./pages/seller/SellerSignup').then((m) => ({ default: m.SellerSignup })));
const StaffLogin = lazy(() => import('./pages/StaffLogin').then((m) => ({ default: m.StaffLogin })));
const StaffResetPassword = lazy(() => import('./pages/StaffResetPassword').then((m) => ({ default: m.StaffResetPassword })));
const AdminAudit = lazy(() => import('./pages/admin/AdminAudit').then((m) => ({ default: m.AdminAudit })));
const AdminMerchantReview = lazy(() => import('./pages/admin/AdminMerchantReview').then((m) => ({ default: m.AdminMerchantReview })));
const AdminMerchants = lazy(() => import('./pages/admin/AdminMerchants').then((m) => ({ default: m.AdminMerchants })));
const AdminModeration = lazy(() => import('./pages/admin/AdminModeration').then((m) => ({ default: m.AdminModeration })));
const AdminReviews = lazy(() => import('./pages/admin/AdminReviews').then((m) => ({ default: m.AdminReviews })));
const AdminReview = lazy(() => import('./pages/admin/AdminReview').then((m) => ({ default: m.AdminReview })));
const PrivacyPage = lazy(() => import('./pages/legal/PrivacyPage').then((m) => ({ default: m.PrivacyPage })));
const TermsPage = lazy(() => import('./pages/legal/TermsPage').then((m) => ({ default: m.TermsPage })));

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
          <Suspense fallback={<div className="flex min-h-screen items-center justify-center font-sans text-sm text-neutral-600" aria-busy="true">Loading…</div>}>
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
            <Route path="/get-started" element={<GetStartedPage />} />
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

            <Route path="/store/:slug" element={<StorePage />} />
            <Route path="/help/:ref" element={<CustomerHelpCase />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </Suspense>
        </CartProvider>
      </AuthProvider>
    </BrowserRouter>);

}
