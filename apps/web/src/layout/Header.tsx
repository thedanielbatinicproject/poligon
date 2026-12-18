import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router';
import type { CurrentUser } from '@poligon/shared';
import logo from '../assets/PoligonLogoNoText.png';
import logoWhite from '../assets/PoligonLogoNoTextWhite.png';
import { useTheme } from '../lib/theme';
import { useI18n } from '../lib/i18n';
import { useSession } from '../lib/session';
import { useToast } from '../lib/toast';
import { api } from '../lib/api';
import { Avatar } from '../ui/Avatar';
import { AutoIcon, LogoutIcon, MenuIcon, MoonIcon, SunIcon } from '../ui/icons';

export function Header() {
  const { user, logout, setUser } = useSession();
  const { choice, effective, cycle } = useTheme();
  const { lang, setLang, t } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const changeLang = async () => {
    const next = lang === 'hr' ? 'en' : 'hr';
    setLang(next);
    if (!user) return;
    try {
      setUser(
        (await api.patch<{ user: CurrentUser }>('/users/me', { preferredLanguage: next })).user,
      );
    } catch (err) {
      toast.error(err);
    }
  };

  const doLogout = async () => {
    setMenuOpen(false);
    try {
      await logout();
      // After the user is cleared: a protected page would otherwise send us to /login first.
      setTimeout(() => navigate('/', { replace: true }), 0);
    } catch (err) {
      toast.error(err);
    }
  };

  const links: { to: string; label: string; show: boolean }[] = [
    { to: '/', label: t('Početna', 'Home'), show: true },
    { to: '/playground', label: 'Playground', show: true },
    { to: '/documents', label: t('Dokumenti', 'Documents'), show: !!user },
    { to: '/tasks', label: t('Zadaci', 'Tasks'), show: !!user },
    {
      to: '/mentor',
      label: 'Mentor',
      show: user?.role === 'mentor' || user?.role === 'admin',
    },
    { to: '/admin', label: 'Admin', show: user?.role === 'admin' },
  ];

  const themeLabel =
    choice === 'auto'
      ? t('Tema: automatski', 'Theme: auto')
      : choice === 'dark'
        ? t('Tema: tamna', 'Theme: dark')
        : t('Tema: svijetla', 'Theme: light');

  return (
    <header className="header glass">
      <Link to="/" className="header__brand">
        <img src={effective === 'dark' ? logoWhite : logo} alt="" width={34} height={34} />
        <span>Poligon</span>
      </Link>
      <button
        className="btn btn--icon btn--ghost header__burger"
        aria-label={t('Izbornik', 'Menu')}
        aria-expanded={navOpen}
        onClick={() => setNavOpen((o) => !o)}
      >
        <MenuIcon />
      </button>
      <nav className={`header__nav${navOpen ? ' is-open' : ''}`} onClick={() => setNavOpen(false)}>
        {links
          .filter((l) => l.show)
          .map((l) => (
            <NavLink key={l.to} to={l.to} end={l.to === '/'} className="nav-link">
              {l.label}
            </NavLink>
          ))}
      </nav>
      <div className="header__actions">
        <button
          className="btn btn--ghost btn--sm"
          onClick={() => void changeLang()}
          title={t('Promijeni jezik', 'Change language')}
        >
          {lang === 'hr' ? 'EN' : 'HR'}
        </button>
        <button
          className="btn btn--icon theme-toggle"
          onClick={cycle}
          aria-label={themeLabel}
          title={themeLabel}
        >
          {choice === 'auto' ? <AutoIcon /> : choice === 'dark' ? <MoonIcon /> : <SunIcon />}
        </button>
        {user ? (
          <div className="user-menu" ref={menuRef}>
            <button
              className="btn btn--ghost user-menu__trigger"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Avatar user={user} size={26} />
              <span className="user-menu__name">{user.displayName}</span>
            </button>
            {menuOpen && (
              <div className="popover user-menu__popover" role="menu">
                <div className="user-menu__who">
                  <strong>{user.displayName}</strong>
                  <span className="muted small">{user.email}</span>
                </div>
                <Link
                  role="menuitem"
                  className="list-item list-item--button"
                  to="/profile"
                  onClick={() => setMenuOpen(false)}
                >
                  {t('Profil i postavke', 'Profile & settings')}
                </Link>
                <button
                  role="menuitem"
                  className="list-item list-item--button"
                  onClick={() => void doLogout()}
                >
                  <LogoutIcon size={16} /> {t('Odjava', 'Log out')}
                </button>
              </div>
            )}
          </div>
        ) : (
          <Link to="/login" className="btn btn--primary">
            {t('Prijava / Registracija', 'Login / Register')}
          </Link>
        )}
      </div>
    </header>
  );
}
