import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import RouteMeta from './components/RouteMeta';
import { IconGradientDefs } from './components/icons';

// Pages load on demand, so the first visit downloads only the screen it opens.
const Home = lazy(() => import('./pages/Home'));
const Login = lazy(() => import('./pages/Login'));
const BattleRoom = lazy(() => import('./pages/BattleRoom'));
const Upload = lazy(() => import('./pages/Upload'));
const SongPage = lazy(() => import('./pages/SongPage'));
const ProfilePage = lazy(() => import('./pages/Profile'));
const Genres = lazy(() => import('./pages/Genres'));
const GenrePage = lazy(() => import('./pages/GenrePage'));
const Leaderboards = lazy(() => import('./pages/Leaderboards'));
const Challenges = lazy(() => import('./pages/Challenges'));
const Admin = lazy(() => import('./pages/Admin'));
const IntroPoster = lazy(() => import('./pages/IntroPoster'));
const Tournaments = lazy(() => import('./pages/Tournaments'));
const TournamentDetail = lazy(() => import('./pages/TournamentDetail'));
const Wallet = lazy(() => import('./pages/Wallet'));
const CreatorPro = lazy(() => import('./pages/CreatorPro'));
const StoreConnect = lazy(() => import('./pages/StoreConnect'));
const FanPass = lazy(() => import('./pages/FanPass'));
const Sponsors = lazy(() => import('./pages/Sponsors'));
const Rooms = lazy(() => import('./pages/Rooms'));
const RoomDetail = lazy(() => import('./pages/RoomDetail'));
const NotFound = lazy(() => import('./pages/NotFound'));
const Stage = lazy(() => import('./pages/Stage'));
const Tonight = lazy(() => import('./pages/Tonight'));
const Legal = lazy(() => import('./pages/Legal'));
const PasswordReset = lazy(() => import('./pages/PasswordReset'));
const VerifyEmail = lazy(() => import('./pages/VerifyEmail'));
const PaymentComplete = lazy(() => import('./pages/PaymentComplete'));
const StoreLanding = lazy(() => import('./pages/StoreLanding'));
const Pricing = lazy(() => import('./pages/Pricing'));

function PageLoading() {
  return (
    <div className="container page-narrow song-state">
      <div className="card gate-card">
        <h1 className="display">LOADING THE STAGE…</h1>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <>
      <IconGradientDefs />
      <RouteMeta />
      <Suspense fallback={<PageLoading />}>
        <Routes>
          <Route path="/stage" element={<Stage />} />
          <Route element={<Layout />}>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<Login mode="login" />} />
            <Route path="/verify-email" element={<VerifyEmail />} />
            <Route path="/register" element={<Login mode="register" />} />
            <Route path="/signup" element={<Navigate to="/register" replace />} />
            <Route path="/sponsor" element={<Navigate to="/sponsors" replace />} />
            <Route path="/forgot-password" element={<PasswordReset mode="request" />} />
            <Route path="/reset-password" element={<PasswordReset mode="reset" />} />
            <Route path="/battle/:id" element={<BattleRoom />} />
            <Route path="/upload" element={<Upload />} />
            <Route path="/song/:id" element={<SongPage />} />
            <Route path="/me" element={<ProfilePage />} />
            <Route path="/u/:userId" element={<ProfilePage />} />
            <Route path="/genres" element={<Genres />} />
            <Route path="/genres/:slug" element={<GenrePage />} />
            <Route path="/leaderboards" element={<Leaderboards />} />
            <Route path="/challenges" element={<Challenges />} />
            <Route path="/tournaments" element={<Tournaments />} />
            <Route path="/tournaments/:id" element={<TournamentDetail />} />
            <Route path="/wallet" element={<Wallet />} />
            <Route path="/pro" element={<CreatorPro />} />
            <Route path="/creator-pro" element={<Navigate to="/pro" replace />} />
            <Route path="/store/payouts/connect" element={<StoreConnect />} />
            <Route path="/store" element={<StoreLanding />} />
            <Route path="/pricing" element={<Pricing />} />
            <Route path="/artist-store" element={<StoreLanding />} />
            <Route path="/payment/complete" element={<PaymentComplete />} />
            <Route path="/fan-pass" element={<FanPass />} />
            <Route path="/sponsors" element={<Sponsors />} />
            <Route path="/rooms" element={<Rooms />} />
            <Route path="/rooms/:slug" element={<RoomDetail />} />
            <Route path="/tonight" element={<Tonight />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/admin-poster" element={<IntroPoster />} />
            <Route path="/how-it-works" element={<Legal doc="how" />} />
            <Route path="/terms" element={<Legal doc="terms" />} />
            <Route path="/privacy" element={<Legal doc="privacy" />} />
            <Route path="/rules" element={<Legal doc="rules" />} />
            <Route path="/community" element={<Navigate to="/rules" replace />} />
            <Route path="/community-rules" element={<Navigate to="/rules" replace />} />
            <Route path="/chat-rules" element={<Navigate to="/rules" replace />} />
            <Route path="/copyright" element={<Legal doc="copyright" />} />
            <Route path="/refunds" element={<Legal doc="refunds" />} />
            <Route path="/contest-rules" element={<Legal doc="contest" />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Suspense>
    </>
  );
}
