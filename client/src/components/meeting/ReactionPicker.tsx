/**
 * CONNECTLY — Phase 12 ReactionPicker Component
 * Quick emoji reaction selector with strict allowlist.
 */

import React, { useEffect, useRef } from 'react';
import { ALLOWED_REACTIONS, type AllowedReaction } from '@/types/chat';

interface ReactionPickerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectReaction: (emoji: AllowedReaction) => void;
  triggerRef?: React.RefObject<HTMLElement>;
}

export const ReactionPicker: React.FC<ReactionPickerProps> = ({
  isOpen,
  onClose,
  onSelectReaction,
  triggerRef,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on click outside or Escape key
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef?.current && triggerRef.current.contains(target)) {
        return;
      }
      if (containerRef.current && !containerRef.current.contains(target)) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, triggerRef]);

  if (!isOpen) return null;

  return (
    <div className="absolute bottom-full mb-2.5 inset-x-0 px-2 flex justify-center pointer-events-none z-50">
      <div
        ref={containerRef}
        role="dialog"
        aria-label="Emoji reactions picker"
        data-element="reaction-picker"
        className="pointer-events-auto flex flex-wrap sm:flex-nowrap items-center justify-center gap-0.5 sm:gap-1 p-1 sm:p-1.5 rounded-2xl bg-[#1C1F24] border border-white/15 shadow-2xl cly-animate-popover max-w-full"
      >
        {ALLOWED_REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            data-reaction={emoji}
            aria-label={`Send ${emoji} reaction`}
            onClick={() => {
              onSelectReaction(emoji);
              onClose();
            }}
            className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-xl text-lg sm:text-xl hover:scale-125 hover:bg-white/10 active:scale-95 transition-transform duration-150 focus:outline-none focus:ring-2 focus:ring-[#5FA399]"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
};
