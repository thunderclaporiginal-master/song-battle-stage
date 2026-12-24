import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import Home from './pages/Home';
import Login from './pages/Login';
import BattleRoom from './pages/BattleRoom';
import Upload from './pages/Upload';
import SongPage from './pages/SongPage';
import ProfilePage from './pages/Profile';
import Genres from './pages/Genres';
import GenrePage from './pages/GenrePage';
import Leaderboards from './pages/Leaderboards';
import Challenges from './pages/Challenges';
import Admin from './pages/Admin';
import IntroPoster from './pages/IntroPoster';
import Tournaments from './pages/Tournaments';
import TournamentDetail from './pages/TournamentDetail';
import Wallet from './pages/Wallet';
import CreatorPro from './pages/CreatorPro';
import StoreConnect from './pages/StoreConnect';
import FanPass from './pages/FanPass';
import Sponsors from './pages/Sponsors';
import Rooms from './pages/Rooms';
import RoomDetail from './pages/RoomDetail';
import NotFound from './pages/NotFound';
import Stage from './pages/Stage';
import Tonight from './pages/Tonight';
import Legal from './pages/Legal';
import PasswordReset from './pages/PasswordReset';
import PaymentComplete from './pages/PaymentComplete';
import StoreLanding from './pages/StoreLanding';
import RouteMeta from './components/RouteMeta';

export default function App() {
  return (
    <>
    <RouteMeta />
    <Routes>
      <Route path="/stage" element={<Stage />} />
      <Route element={<Layout />}>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<Login mode="login" />} />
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
    </>
  );
}
