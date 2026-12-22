"use client";

import { useUndo } from '@/contexts/UndoContext';
import { MdUndo, MdClose } from 'react-icons/md';
import { useCallback, useEffect, useRef, useState } from 'react';

export default function UndoToast() {
  const { hasUndo, undoId, isUndoing, performUndo, clearUndo } = useUndo();
  const [visible, setVisible] = useState(hasUndo);
  const [lastUndoId, setLastUndoId] = useState(undoId);
  const [undoError, setUndoError] = useState(null);
  const hideTimerRef = useRef(null);
  const clearTimerRef = useRef(null);

  const clearAllTimers = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (clearTimerRef.current) {
      clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
  }, []);

  const scheduleDismiss = useCallback((delayMs = 30000) => {
    clearAllTimers();
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      setVisible(false);
      clearTimerRef.current = setTimeout(() => {
        clearTimerRef.current = null;
        clearUndo();
      }, 300);
    }, delayMs);
  }, [clearAllTimers, clearUndo]);

  if (hasUndo && undoId !== lastUndoId) {
    setLastUndoId(undoId);
    setVisible(true);
    setUndoError(null);
  } else if (!hasUndo && visible) {
    setVisible(false);
    setUndoError(null);
  }

  useEffect(() => {
    if (!hasUndo) {
      clearAllTimers();
      return undefined;
    }
    scheduleDismiss(30000);
    return clearAllTimers;
  }, [hasUndo, undoId, scheduleDismiss, clearAllTimers]);

  const handleClose = () => {
    clearAllTimers();
    setVisible(false);
    setUndoError(null);
    clearTimerRef.current = setTimeout(() => {
      clearTimerRef.current = null;
      clearUndo();
    }, 300);
  };

  const handleUndo = async () => {
    setUndoError(null);
    const result = await performUndo();
    if (result && result.success === false) {
      setUndoError(result.error?.message || 'Não foi possível desfazer a ação.');
      scheduleDismiss(30000);
    }
  };

  if (!hasUndo && !visible) {
    return null;
  }

  return (
    <div
      className={`undo-toast ${visible ? 'show' : ''}`}
      role={undoError ? 'alert' : 'status'}
      style={{
        transform: visible ? 'translateX(-50%) translateY(0)' : 'translateX(-50%) translateY(100px)',
        opacity: visible ? 1 : 0,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
        <span style={{ fontSize: '14px', fontWeight: 500 }}>
          Ação realizada
        </span>
        {undoError && (
          <span style={{ fontSize: '12px', color: 'var(--danger, #f87171)', lineHeight: 1.3 }}>
            {undoError}
          </span>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
        <button
          type="button"
          className="btn btn-primary"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '6px 12px',
            fontSize: '13px',
            borderRadius: 'var(--radius-sm)'
          }}
          onClick={handleUndo}
          disabled={isUndoing}
        >
          <MdUndo size={16} />
          {isUndoing ? "Desfazendo..." : "Desfazer"}
        </button>
        <button
          type="button"
          onClick={handleClose}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--text-muted)',
            cursor: 'pointer',
            padding: '4px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
          aria-label="Fechar"
        >
          <MdClose size={20} />
        </button>
      </div>
    </div>
  );
}
