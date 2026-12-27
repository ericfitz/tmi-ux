// This project uses vitest for all unit tests, with native vitest syntax
// This project uses playwright for all integration tests
// Do not use Jasmine or Jest, or Jasmine or Jest syntax anywhere in the project

import '@angular/compiler';
import { NEVER, of } from 'rxjs';
import { vi, describe, it, expect, beforeEach } from 'vitest';

import { AppNotificationService } from './app-notification.service';
import { WebSocketState } from '../../../../core/services/websocket.adapter';

describe('AppNotificationService', () => {
  let service: AppNotificationService;
  let mockSnackBar: any;
  let mockLogger: any;
  let mockTransloco: any;

  beforeEach(() => {
    // Create mocks
    mockSnackBar = {
      open: vi.fn(),
      dismiss: vi.fn(),
    };

    mockLogger = {
      info: vi.fn(),
      debug: vi.fn(),
      debugComponent: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    mockTransloco = {
      translate: vi.fn((key: string, params?: Record<string, string>) => {
        // Mock translations matching en-US.json values
        const translations: Record<string, string> = {
          'collaboration.userJoined': `${params?.['user'] || 'User'} joined the collaboration`,
          'collaboration.userLeft': `${params?.['user'] || 'User'} left the collaboration`,
          'common.dismiss': 'Dismiss',
          'common.retry': 'Retry',
          'notifications.actions.login': 'Login',
          'notifications.presenter.assignedYou': 'You are now the presenter',
          'notifications.presenter.assigned': `${params?.['user'] || 'User'} is now the presenter`,
          'notifications.websocket.connectionError': 'Connection error. Working in offline mode.',
          'notifications.websocket.multipleFailed':
            'Connection failed after multiple attempts. Working in offline mode.',
        };
        return translations[key] || key;
      }),
    };

    // Setup default snackbar behavior
    const mockSnackBarRef = {
      onAction: vi.fn(() => of(null)),
      afterDismissed: vi.fn(() => of(null)),
      dismiss: vi.fn(),
    };
    mockSnackBar.open.mockReturnValue(mockSnackBarRef);

    // Create service instance directly with mocks
    service = new AppNotificationService(mockSnackBar, mockLogger, mockTransloco);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should show basic notifications', () => {
    const message = 'Test notification';

    service.show(message).subscribe();

    expect(mockSnackBar.open).toHaveBeenCalledWith(
      message,
      'Dismiss',
      expect.objectContaining({
        duration: 3000,
      }),
    );
  });

  it('should suppress WebSocket success notifications', () => {
    // Success states should not show notifications (already indicated by UI icons)
    service.showWebSocketStatus(WebSocketState.CONNECTED).subscribe();
    service.showWebSocketStatus(WebSocketState.CONNECTING).subscribe();
    service.showWebSocketStatus(WebSocketState.RECONNECTING).subscribe();

    expect(mockSnackBar.open).not.toHaveBeenCalled();
  });

  it('should show WebSocket error notifications', () => {
    service.showWebSocketStatus(WebSocketState.ERROR).subscribe();

    expect(mockSnackBar.open).toHaveBeenCalledWith(
      'Connection error. Working in offline mode.',
      'Retry',
      expect.objectContaining({
        actionCallback: undefined,
        actionLabel: 'Retry',
        type: 'error',
      }),
    );
  });

  it('should suppress session start/end notifications', () => {
    // Session start/end should not show notifications (already indicated by collaboration icon)
    service.showSessionEvent('started').subscribe();
    service.showSessionEvent('ended').subscribe();

    expect(mockSnackBar.open).not.toHaveBeenCalled();
  });

  it('should show user join/leave notifications', () => {
    service.showSessionEvent('userJoined', 'John Doe').subscribe();

    expect(mockSnackBar.open).toHaveBeenCalledWith(
      'John Doe joined the collaboration',
      'Dismiss',
      expect.any(Object),
    );
  });

  it('should show presenter event notifications', () => {
    service.showPresenterEvent('assigned').subscribe();

    expect(mockSnackBar.open).toHaveBeenCalledWith(
      'You are now the presenter',
      'Dismiss',
      expect.any(Object),
    );
  });

  it('should dismiss all notifications', () => {
    service.dismissAll();

    expect(mockSnackBar.dismiss).toHaveBeenCalled();
  });

  describe('showSoloTransition', () => {
    beforeEach(() => {
      mockTransloco.translate.mockImplementation((key: string) => {
        const translations: Record<string, string> = {
          'collaboration.soloTransition.left':
            "You left the collaboration session — you're now working solo.",
          'collaboration.soloTransition.endedByYou':
            "You ended the collaboration session — you're now working solo.",
          'collaboration.soloTransition.disconnected':
            "The collaboration session ended or the connection was lost — you're now working solo. You can rejoin from the collaboration button.",
          'collaboration.soloTransition.error':
            "The collaboration session ended due to an error — you're now working solo.",
          'common.dismiss': 'Dismiss',
        };
        return translations[key] || key;
      });
    });

    it('should show a snackbar for the "left" reason', () => {
      service.showSoloTransition('left').subscribe();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        "You left the collaboration session — you're now working solo.",
        'Dismiss',
        expect.any(Object),
      );
    });

    it('should show a snackbar for the "ended_by_you" reason', () => {
      service.showSoloTransition('ended_by_you').subscribe();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        "You ended the collaboration session — you're now working solo.",
        'Dismiss',
        expect.any(Object),
      );
    });

    it('should show a warning-level snackbar for the "disconnected" reason', () => {
      service.showSoloTransition('disconnected').subscribe();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        "The collaboration session ended or the connection was lost — you're now working solo. You can rejoin from the collaboration button.",
        'Dismiss',
        expect.objectContaining({
          panelClass: ['notification-warning'],
          duration: 6000,
        }),
      );
    });

    it.each([
      ['left_after_rejections', 'collaboration.soloTransition.leftAfterRejections'],
      ['ended_after_rejections', 'collaboration.soloTransition.endedAfterRejections'],
      ['end_failed', 'collaboration.soloTransition.endFailed'],
    ] as const)('should show a warning-level snackbar for the "%s" reason', (reason, key) => {
      service.showSoloTransition(reason).subscribe();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        key,
        'Dismiss',
        expect.objectContaining({ panelClass: ['notification-warning'], duration: 6000 }),
      );
    });

    it('should show a snackbar for the "error" reason', () => {
      service.showSoloTransition('error').subscribe();

      expect(mockSnackBar.open).toHaveBeenCalledWith(
        "The collaboration session ended due to an error — you're now working solo.",
        'Dismiss',
        expect.any(Object),
      );
    });
  });

  it.each([
    ['a load problem', 'showDiagramLoadFailed', () => service.dismissDiagramLoadProblem()],
    [
      'a lost connection',
      'showLostConnection',
      () => service.showWebSocketStatus(WebSocketState.CONNECTED).subscribe(),
    ],
  ] as const)('removes the message about %s once it is over (#1130)', (_name, show, dismiss) => {
    const ref = { onAction: () => NEVER, afterDismissed: () => NEVER, dismiss: vi.fn() };
    mockSnackBar.open.mockReturnValue(ref);
    if (show === 'showDiagramLoadFailed') service.showDiagramLoadFailed().subscribe();
    else service.showWebSocketStatus(WebSocketState.FAILED).subscribe();
    expect(ref.dismiss).not.toHaveBeenCalled();

    dismiss();

    expect(ref.dismiss).toHaveBeenCalledTimes(1);
  });
});
