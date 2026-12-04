import React, { useEffect, useRef } from 'react';
import { AppSidebar } from './AppSidebar';
import { X } from 'lucide-react';
import { acquireModalLock, releaseModalLock } from '@/components/ui/modalStack';

interface MobileNavigationDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

export const MobileNavigationDrawer: React.FC<MobileNavigationDrawerProps> = ({
  isOpen,
  onClose,
}) => {
  const drawerRef = useRef<HTMLDivElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (isOpen) {
      prevFocusRef.current = document.activeElement as HTMLElement | null;
      acquireModalLock('mobile-nav-drawer');
      const mediaQuery =
        typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1024px)') : null;
      const handleViewportChange = (event: MediaQueryListEvent) => {
        if (event.matches) {
          onCloseRef.current();
        }
      };
      mediaQuery?.addEventListener?.('change', handleViewportChange);

      const timer = setTimeout(() => {
        const closeBtn = drawerRef.current?.querySelector<HTMLButtonElement>('button[data-drawer-close="true"]');
        closeBtn?.focus();
      }, 50);
      return () => {
        clearTimeout(timer);
        mediaQuery?.removeEventListener?.('change', handleViewportChange);
        releaseModalLock('mobile-nav-drawer');
      };
    } else {
      if (prevFocusRef.current && typeof prevFocusRef.current.focus === 'function') {
        prevFocusRef.current.focus();
      }
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }

      if (e.key === 'Tab' && drawerRef.current) {
        const focusableElements = drawerRef.current.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        const firstEl = focusableElements[0];
        const lastEl = focusableElements[focusableElements.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === firstEl) {
            e.preventDefault();
            lastEl?.focus();
          }
        } else {
          if (document.activeElement === lastEl) {
            e.preventDefault();
            firstEl?.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mobile Navigation Menu"
      className="fixed inset-0 z-50 lg:hidden"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-[#141619]/65 transition-opacity duration-200"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Drawer */}
      <div
        ref={drawerRef}
        className="fixed inset-y-0 left-0 w-72 max-w-[85vw] h-[100dvh] bg-[#FAF9F6] dark:bg-[#1C1F24] shadow-2xl flex flex-col z-10 duration-200"
      >
        <div className="absolute top-3 right-3 z-10">
          <button
            type="button"
            data-drawer-close="true"
            onClick={onClose}
            aria-label="Close navigation"
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-[#7C848D] dark:text-[#A3AAB2] hover:text-[#1F2428] dark:hover:text-[#EAECEE] hover:bg-[#F3F2EE] dark:hover:bg-[#24282E] transition-colors focus:outline-none focus:ring-2 focus:ring-[#2F6F68]/30 dark:focus:ring-[#5FA399]/30"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <AppSidebar onCloseMobile={onClose} className="!w-full border-r-0" />
      </div>
    </div>
  );
};
