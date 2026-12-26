import '@angular/compiler';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { of, Subject } from 'rxjs';

import { WebSocketState } from '../../../../core/services/websocket.adapter';
import { InfraDfdWebsocketAdapter } from './infra-dfd-websocket.adapter';

type Args = ConstructorParameters<typeof InfraDfdWebsocketAdapter>;

describe('InfraDfdWebsocketAdapter participants', () => {
  let adapter: InfraDfdWebsocketAdapter;
  let connectionState$: Subject<WebSocketState>;
  let messages$: Subject<unknown>;
  const showSessionEvent = vi.fn(() => of(undefined));

  /** The server leaves out the initiating user of a join or a leave. */
  const update = (ids: string[], initiator: object = {}): void =>
    messages$.next({
      message_type: 'participants_update',
      participants: ids.map(id => ({ user: { provider_id: id, display_name: id } })),
      ...initiator,
    });

  beforeEach(() => {
    showSessionEvent.mockClear();
    connectionState$ = new Subject();
    messages$ = new Subject();
    adapter = new InfraDfdWebsocketAdapter(
      { info: vi.fn(), warn: vi.fn(), debugComponent: vi.fn() } as unknown as Args[0],
      {
        connectionState$,
        getTMIMessagesOfType: (type: string) =>
          type === 'participants_update' ? messages$ : new Subject(),
      } as unknown as Args[1],
      {} as Args[2],
      { showSessionEvent } as unknown as Args[3],
    );
    adapter.initialize();
  });

  it.each([
    ['null', { initiating_user: null }],
    ['left out', {}],
  ])('reports a join and a leave when the initiating user is %s', (_name, initiator) => {
    const counts: number[] = [];
    adapter.domainEvents$.subscribe(event => {
      if (event.type === 'participants-updated') counts.push(event.participants.length);
    });

    update(['host'], initiator);
    update(['host', 'guest'], initiator);
    update(['host'], initiator);

    expect(showSessionEvent.mock.calls).toEqual([
      ['userJoined', 'guest'],
      ['userLeft', 'guest'],
    ]);
    expect(counts).toEqual([1, 2, 1]);
  });

  it('does not compare the participants with those of an earlier connection', () => {
    connectionState$.next(WebSocketState.CONNECTED);
    update(['me', 'other']);
    connectionState$.next(WebSocketState.DISCONNECTED);
    connectionState$.next(WebSocketState.CONNECTED);
    update(['me', 'new']);

    expect(showSessionEvent).not.toHaveBeenCalled();
  });

  it('handles each message once after another diagram is opened', () => {
    adapter.initialize();
    const events: string[] = [];
    adapter.domainEvents$.subscribe(event => events.push(event.type));

    update(['me']);

    expect(events).toEqual(['participants-updated']);
  });
});
