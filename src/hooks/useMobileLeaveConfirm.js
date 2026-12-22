'use client';

import { useEffect } from 'react';

const LEAVE_CONFIRM_MARKER = '__fdLeaveConfirm';

function buildStateWithMarker(baseState) {
  if (baseState && typeof baseState === 'object') {
    return { ...baseState, [LEAVE_CONFIRM_MARKER]: true };
  }
  return { [LEAVE_CONFIRM_MARKER]: true };
}

export function useMobileLeaveConfirm(shouldConfirm = true) {
  useEffect(() => {
    if (!shouldConfirm) return;
    if (typeof window === 'undefined' || window.innerWidth > 768) return;

    const currentUrl = window.location.href;
    const handleBeforeUnload = (e) => {
      if (window.innerWidth <= 768) {
        e.preventDefault();
        e.returnValue = '';
        return '';
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    let pushed = false;
    if (!window.history.state?.[LEAVE_CONFIRM_MARKER]) {
      window.history.pushState(buildStateWithMarker(window.history.state), '', currentUrl);
      pushed = true;
    }

    let isLeaving = false;

    const handlePopState = () => {
      if (isLeaving) return;
      if (window.innerWidth <= 768) {
        const confirmed = window.confirm('Você tem certeza que quer sair dessa página?');
        if (!confirmed) {
          window.history.pushState(buildStateWithMarker(window.history.state), '', currentUrl);
        } else {
          isLeaving = true;
          window.removeEventListener('popstate', handlePopState);
          window.history.back();
        }
      }
    };

    window.addEventListener('popstate', handlePopState);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('popstate', handlePopState);
      if (pushed && !isLeaving && window.history.state?.[LEAVE_CONFIRM_MARKER]) {
        isLeaving = true;
        window.history.back();
      }
    };
  }, [shouldConfirm]);
}
