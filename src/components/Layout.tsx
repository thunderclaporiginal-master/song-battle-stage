import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BadgeCheck,
  Bell,
  CalendarDays,
  CheckCheck,
  ChevronDown,
  Home,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  Mic2,
  Radio,
  Sparkles,
  Music2,
  PlusCircle,
  Receipt,
  ShieldAlert,
  Swords,
  Trophy,
  User as UserIcon,
  Wallet,
  X,
} from 'lucide-react';
import { api, timeAgo } from '../api';
import { useAuth } from '../auth';
import { socket } from '../socket';
import type { NotificationItem } from '../types';

function Brand() {
  return (
    <Link to="/" className="brand" aria-label="Song Face-Off home">
      <span className="brand-mark">
        <Mic2 size={20} strokeWidth={2.6} />
      </span>
      <span className="brand-text">
        <span className="brand-top">Song</span>
        <span className="brand-bottom">Face-Off</span>
      </span>
    </Link>
  );
}

export default function Layout() {
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [notifs, setNotifs] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const moreActive = ['/tournaments', '/rooms', '/fan-pass', '/pro', '/sponsors', '/admin'].some(
    (p) => location.pathname === p || location.pathname.startsWith(`${p}/`)
  );
  const navigate = useNavigate();
  // The fixed bottom bar covers login fields and demo buttons on phones, so hide it on auth pages.
  const isAuthPage = ['/login', '/register', '/forgot-password', '/reset-password', '/verify-email'].includes(location.pathname);

  // Mark auth routes on <html> so their scroll padding can match the login layout.
  useEffect(() => {
    document.documentElement.classList.toggle('auth-route', isAuthPage);
    return () => document.documentElement.classList.remove('auth-route');
  }, [isAuthPage]);

  const loadNotifs = useCallback(async () => {
    if (!user) return;
    try {
      const res = await api<{ items: NotificationItem[]; unread: number }>('/api/notifications');
      setNotifs(res.items);
      setUnread(res.unread);
    } catch {
      // The bell is non-critical; the rest of the stage keeps working.
    }
  }, [user]);

  useEffect(() => {
    setMenuOpen(false);
    setMobileOpen(false);
    setNotifOpen(false);
    setMoreOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (location.hash) {
      const id = location.hash.slice(1);
      const t = setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
      return () => clearTimeout(t);
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [location.pathname, location.hash]);

  // Track the phone keyboard with the visual viewport. This toggles a CSS class and a
  // --kb CSS variable, and lifts a focused auth field that would sit under the keyboard.
  // It does not run on focus, and it never resets the scroll position.
  useEffect(() => {
    const viewHeight = () => window.visualViewport?.height ?? window.innerHeight;
    const layoutHeight = () => document.documentElement.clientHeight || window.innerHeight;
    let base = viewHeight();
    let kbNow = 0;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const view = viewHeight();
      if (view > base) base = view;
      const phoneWidth = window.matchMedia('(max-width: 980px)').matches;
      const kb = Math.max(0, base - view);
      const open = phoneWidth && kb > 120;
      kbNow = open ? kb : 0;
      document.documentElement.classList.toggle('keyboard-open', open);
      // The part of the keyboard that covers the page when the browser does not resize content.
      const resized = Math.max(0, base - layoutHeight());
      const overlay = open ? Math.max(0, kb - resized) : 0;
      document.documentElement.style.setProperty('--kb', `${overlay}px`);
      if (!open) return;
      // Chrome does not re-scroll a field that was focused before the keyboard opened.
      // Lift only a focused login/register field, and only when the keyboard covers it.
      const el = document.activeElement as HTMLElement | null;
      if (!el || !el.matches('input, textarea, select') || !el.closest('.auth-page')) return;
      const rect = el.getBoundingClientRect();
      const vvTop = window.visualViewport?.offsetTop ?? 0;
      const header = document.querySelector('.site-header')?.getBoundingClientRect().bottom ?? 0;
      const topLimit = Math.max(vvTop, header + 8);
      const bottomLimit = vvTop + view - 24;
      let delta = 0;
      if (rect.bottom > bottomLimit) delta = rect.bottom - bottomLimit;
      else if (rect.top < topLimit) delta = rect.top - topLimit;
      if (delta) window.scrollBy(0, delta);
    };
    const onResize = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    const onOrientation = () => {
      window.setTimeout(() => {
        const active = document.activeElement;
        const typing = active instanceof HTMLElement && active.matches('input, textarea, select, [contenteditable="true"]');
        // Keep the keyboard baseline while a field is active; otherwise the new orientation sets it.
        if (typing && kbNow > 120) base = viewHeight() + kbNow;
        else if (!typing) base = viewHeight();
        measure();
      }, 250);
    };
    // A tap on another field while the keyboard is already open fires no resize event.
    // Lift that field after the tap gesture ends so the tap never lands on a moved button.
    let focusTimer = 0;
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || !target.matches('input, textarea, select') || !target.closest('.auth-page')) return;
      window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(onResize, 320);
    };
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onOrientation);
    document.addEventListener('focusin', onFocusIn);
    measure();
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(focusTimer);
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onOrientation);
      document.removeEventListener('focusin', onFocusIn);
      document.documentElement.classList.remove('keyboard-open');
      document.documentElement.style.removeProperty('--kb');
    };
  }, []);

  useEffect(() => {
    if (!menuOpen && !notifOpen && !moreOpen) return;
    const onClick = (e: MouseEvent) => {
      if (menuOpen && menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
      if (notifOpen && notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (moreOpen && moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [menuOpen, notifOpen, moreOpen]);

  useEffect(() => {
    if (!user) {
      setNotifs([]);
      setUnread(0);
      return;
    }
    loadNotifs();
  }, [user, loadNotifs]);

  useEffect(() => {
    if (!user) return;
    const onNew = () => loadNotifs();
    socket.on('notification:new', onNew);
    return () => {
      socket.off('notification:new', onNew);
    };
  }, [user, loadNotifs]);

  const handleLogout = () => {
    logout();
    setMenuOpen(false);
    navigate('/');
  };

  const toggleNotifs = async () => {
    setMenuOpen(false);
    setMoreOpen(false);
    setNotifOpen((v) => !v);
    await loadNotifs();
  };

  const openNotification = async (n: NotificationItem) => {
    setNotifOpen(false);
    if (!n.read) {
      try {
        const res = await api<{ items: NotificationItem[]; unread: number }>(`/api/notifications/${n.id}/read`, { method: 'POST', body: {} });
        setNotifs(res.items);
        setUnread(res.unread);
      } catch {
        // Keep navigation working even if the read flag fails.
      }
    }
    if (n.link) navigate(n.link);
  };

  const markAllRead = async () => {
    try {
      const res = await api<{ items: NotificationItem[]; unread: number }>('/api/notifications/read-all', { method: 'POST', body: {} });
      setNotifs(res.items);
      setUnread(res.unread);
    } catch {
      // Ignore.
    }
  };

  const initials = (user?.name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

  const isAdmin = user?.role === 'admin';
  const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? 'nav-link active' : 'nav-link');

  return (
    <div className={isAuthPage ? 'app-shell is-auth' : 'app-shell'}>
      <header className="site-header">
        <div className="container header-inner">
          <Brand />
          <nav className="desktop-nav" aria-label="Main">
            <NavLink to="/" end className={navClass}>
              Home
            </NavLink>
            <NavLink to="/tonight" className={navClass}>
              Tonight
            </NavLink>
            <NavLink to="/genres" className={navClass}>
              Genres
            </NavLink>
            <NavLink to="/leaderboards" className={navClass}>
              Leaderboards
            </NavLink>
            {!isAdmin && (
              <NavLink to="/upload" className={navClass}>
                Upload
              </NavLink>
            )}
            <div className="nav-more" ref={moreRef}>
              <button
                type="button"
                className={`nav-link nav-more-btn ${moreActive || moreOpen ? 'active' : ''}`}
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                onClick={() => {
                  setMoreOpen((v) => !v);
                  setMenuOpen(false);
                  setNotifOpen(false);
                }}
              >
                More <ChevronDown size={15} />
              </button>
              {moreOpen && (
                <div className="nav-more-menu" role="menu">
                  <NavLink to="/tournaments" className="dropdown-item" role="menuitem">
                    <Trophy size={16} /> Tournaments
                  </NavLink>
                  <NavLink to="/rooms" className="dropdown-item" role="menuitem">
                    <Radio size={16} /> Battle rooms
                  </NavLink>
                  <NavLink to="/fan-pass" className="dropdown-item" role="menuitem">
                    <Sparkles size={16} /> Fan Pass
                  </NavLink>
                  <NavLink to="/pro" className="dropdown-item" role="menuitem">
                    <BadgeCheck size={16} /> Creator Pro
                  </NavLink>
                  <NavLink to="/sponsors" className="dropdown-item" role="menuitem">
                    <Megaphone size={16} /> Sponsor slots
                  </NavLink>
                  <NavLink to="/pricing" className="dropdown-item" role="menuitem">
                    <Receipt size={16} /> Pricing
                  </NavLink>
                  {user?.role === 'admin' && (
                    <NavLink to="/admin" className="dropdown-item" role="menuitem">
                      <ShieldAlert size={16} /> Song Face-Off Team
                    </NavLink>
                  )}
                </div>
              )}
            </div>
          </nav>

          <div className="header-actions">
            {user ? (
              <>
                <div className="notif-wrap" ref={notifRef}>
                  <button
                    type="button"
                    className={`icon-btn notif-btn ${notifOpen ? 'active' : ''}`}
                    onClick={toggleNotifs}
                    aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
                    aria-expanded={notifOpen}
                  >
                    <Bell size={19} />
                    {unread > 0 && <span className="notif-count">{unread > 9 ? '9+' : unread}</span>}
                  </button>
                  {notifOpen && (
                    <div className="notif-dropdown" role="menu">
                      <div className="notif-head">
                        <strong>Notifications</strong>
                        {unread > 0 && (
                          <button type="button" className="text-link as-link notif-readall" onClick={markAllRead}>
                            <CheckCheck size={14} /> Mark all read
                          </button>
                        )}
                      </div>
                      {notifs.length ? (
                        <div className="notif-list">
                          {notifs.map((n) => (
                            <button
                              key={n.id}
                              type="button"
                              className={`notif-item ${n.read ? '' : 'unread'} kind-${n.kind}`}
                              onClick={() => openNotification(n)}
                              role="menuitem"
                            >
                              <span className="notif-dot" />
                              <span className="notif-copy">
                                <strong>{n.title}</strong>
                                <span>{n.body}</span>
                                <small>{timeAgo(n.createdAt)}</small>
                              </span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="notif-empty">No notifications yet. Your match, battle, win, challenge, rematch, and Daily Champion news lands here.</p>
                      )}
                    </div>
                  )}
                </div>
                <div className="user-menu" ref={menuRef}>
                  <button
                    type="button"
                    className="user-chip"
                    onClick={() => {
                      setMenuOpen((v) => !v);
                      setNotifOpen(false);
                      setMoreOpen(false);
                    }}
                    aria-expanded={menuOpen}
                    aria-label="Account menu"
                  >
                    <span className="avatar-dot" style={{ background: user.accentColor }}>
                      {user.avatarUrl ? <img src={user.avatarUrl} alt="" /> : initials}
                    </span>
                    <span className="user-chip-name">{user.name}</span>
                    {user.isPro && <span className="mini-badge gold">PRO</span>}
                    {user.hasFanPass && <span className="mini-badge cyan">PASS</span>}
                  </button>
                  {menuOpen && (
                    <div className="user-dropdown" role="menu">
                      <div className="user-dropdown-head">
                        <strong>{user.name}</strong>
                        <span>@{user.handle}</span>
                      </div>
                      <Link to="/me" className="dropdown-item" role="menuitem">
                        <UserIcon size={16} /> My Stage
                      </Link>
                      <Link to="/tonight" className="dropdown-item" role="menuitem">
                        <CalendarDays size={16} /> Tonight on stage
                      </Link>
                      {!isAdmin && (
                        <Link to="/challenges" className="dropdown-item" role="menuitem">
                          <Swords size={16} /> Challenges
                        </Link>
                      )}
                      <Link to="/wallet" className="dropdown-item" role="menuitem">
                        <Wallet size={16} /> Wallet
                      </Link>
                      <Link to="/how-it-works" className="dropdown-item" role="menuitem">
                        <Sparkles size={16} /> How it works
                      </Link>
                      <Link to="/pro" className="dropdown-item" role="menuitem">
                        <BadgeCheck size={16} /> Creator Pro
                      </Link>
                      <Link to="/fan-pass" className="dropdown-item" role="menuitem">
                        <Sparkles size={16} /> Fan Pass
                      </Link>
                      <Link to="/rooms" className="dropdown-item" role="menuitem">
                        <Radio size={16} /> Battle rooms
                      </Link>
                      <Link to="/sponsors" className="dropdown-item" role="menuitem">
                        <Megaphone size={16} /> Sponsor slots
                      </Link>
                      {!isAdmin && (
                        <Link to="/upload" className="dropdown-item" role="menuitem">
                          <PlusCircle size={16} /> Upload a song
                        </Link>
                      )}
                      {user.role === 'admin' && (
                        <Link to="/admin" className="dropdown-item" role="menuitem">
                          <ShieldAlert size={16} /> Song Face-Off Team
                        </Link>
                      )}
                      <button type="button" className="dropdown-item danger" onClick={handleLogout} role="menuitem">
                        <LogOut size={16} /> Log out
                      </button>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                {location.pathname !== '/login' && (
                  <Link to="/login" className="btn btn-ghost btn-sm hide-xs">
                    Log in
                  </Link>
                )}
                {location.pathname !== '/register' && (
                  <Link to="/register" className="btn btn-gold btn-sm">
                    Join free
                  </Link>
                )}
              </>
            )}
            <button
              type="button"
              className="icon-btn mobile-menu-btn"
              aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen((v) => !v)}
            >
              {mobileOpen ? <X size={22} /> : <Menu size={22} />}
            </button>
          </div>
        </div>
        {mobileOpen && (
          <div className="mobile-drawer">
            <Link to="/" className="mobile-drawer-link">
              <Home size={18} /> Home
            </Link>
            <Link to="/how-it-works" className="mobile-drawer-link">
              <Sparkles size={18} /> How it works
            </Link>
            <Link to="/tonight" className="mobile-drawer-link">
              <CalendarDays size={18} /> Tonight on stage
            </Link>
            <Link to="/genres" className="mobile-drawer-link">
              <Music2 size={18} /> Genres
            </Link>
            <Link to="/leaderboards" className="mobile-drawer-link">
              <Trophy size={18} /> Leaderboards
            </Link>
            <span className="mobile-drawer-label">More</span>
            <Link to="/tournaments" className="mobile-drawer-link">
              <CalendarDays size={18} /> Tournaments
            </Link>
            <Link to="/rooms" className="mobile-drawer-link">
              <Radio size={18} /> Battle rooms
            </Link>
            <Link to="/fan-pass" className="mobile-drawer-link">
              <Sparkles size={18} /> Fan Pass
            </Link>
            <Link to="/sponsors" className="mobile-drawer-link">
              <Megaphone size={18} /> Sponsor slots
            </Link>
            {user && !isAdmin && (
              <Link to="/challenges" className="mobile-drawer-link">
                <Swords size={18} /> Challenges
              </Link>
            )}
            {user && (
              <Link to="/wallet" className="mobile-drawer-link">
                <Wallet size={18} /> Wallet
              </Link>
            )}
            <Link to="/pro" className="mobile-drawer-link">
              <BadgeCheck size={18} /> Creator Pro
            </Link>
            <Link to="/pricing" className="mobile-drawer-link">
              <Receipt size={18} /> Pricing
            </Link>
            {!isAdmin && (
              <Link to="/upload" className="mobile-drawer-link">
                <PlusCircle size={18} /> Upload a song
              </Link>
            )}
            {user?.role === 'admin' && (
              <Link to="/admin" className="mobile-drawer-link">
                <ShieldAlert size={18} /> Song Face-Off Team
              </Link>
            )}
            {user ? (
              <>
                <Link to="/me" className="mobile-drawer-link">
                  <UserIcon size={18} /> My Stage
                </Link>
                <button type="button" className="mobile-drawer-link as-button" onClick={handleLogout}>
                  <LogOut size={18} /> Log out
                </button>
              </>
            ) : (
              <div className="mobile-drawer-auth">
                <Link to="/login" className="btn btn-ghost btn-block">
                  Log in
                </Link>
                <Link to="/register" className="btn btn-gold btn-block">
                  Create free account
                </Link>
              </div>
            )}
          </div>
        )}
      </header>

      {user && user.emailVerified === false && location.pathname !== '/verify-email' && (
        <div className="verify-banner" role="status">
          <Mail size={15} />
          <span>
            Verify your email to vote.{' '}
            <Link to="/verify-email">Verify email</Link>
          </span>
        </div>
      )}

      <main className="site-main">
        <Outlet />
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <Brand />
          <p className="footer-tag">Same genre first. Open Genre by choice. Hear Artist A. Hear Artist B. Vote.</p>
          <p className="footer-rule">
            <strong>The stage rule:</strong> money buys stage, status, and access. It never buys votes or wins.
          </p>
          <nav className="footer-links" aria-label="Rules and legal">
            <Link to="/how-it-works">How it works</Link>
            <Link to="/rooms">Battle rooms</Link>
            <Link to="/pro">Creator Pro</Link>
            <Link to="/fan-pass">Fan Pass</Link>
            <Link to="/sponsors">Sponsor slots</Link>
            <Link to="/pricing">Pricing</Link>
            <Link to="/terms">Terms of Service</Link>
            <Link to="/privacy">Privacy Policy</Link>
            <Link to="/rules">Community Rules</Link>
            <Link to="/copyright">Copyright</Link>
            <Link to="/refunds">Refunds</Link>
            <Link to="/contest-rules">Contest Rules</Link>
          </nav>
          <span className="footer-copy">© {new Date().getFullYear()} Song Face-Off · Thunderclap Original</span>
        </div>
      </footer>

      {/* Always rendered so the bar does not mount or unmount on reload. CSS hides it on auth pages and with the keyboard. */}
      <nav className="bottom-nav" aria-label="Mobile navigation">
        <NavLink to="/" end className={({ isActive }) => (isActive ? 'bottom-link active' : 'bottom-link')}>
          <Home size={21} />
          <span>Home</span>
        </NavLink>
        <NavLink to="/genres" className={({ isActive }) => (isActive ? 'bottom-link active' : 'bottom-link')}>
          <Music2 size={21} />
          <span>Genres</span>
        </NavLink>
        {!isAdmin && (
          <Link to="/upload" className="bottom-upload" aria-label="Upload a song">
            <PlusCircle size={22} />
            <span>Upload</span>
          </Link>
        )}
        <NavLink to={isAdmin ? '/admin' : user ? '/challenges' : '/leaderboards'} className={({ isActive }) => (isActive ? 'bottom-link active' : 'bottom-link')}>
          {isAdmin ? <ShieldAlert size={21} /> : user ? <Swords size={21} /> : <Trophy size={21} />}
          <span>{isAdmin ? 'Team' : user ? 'Challenges' : 'Boards'}</span>
        </NavLink>
        <Link to={user ? '/me' : '/login'} className="bottom-link">
          <UserIcon size={21} />
          <span>{user ? 'My Stage' : 'Log in'}</span>
        </Link>
      </nav>
    </div>
  );
}
