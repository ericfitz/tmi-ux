import '@angular/compiler';

import { describe, expect, it, vi } from 'vitest';
import { of } from 'rxjs';

import { InfraDfdWebsocketAdapter } from './infra-dfd-websocket.adapter';

type Args = ConstructorParameters<typeof InfraDfdWebsocketAdapter>;

describe('InfraDfdWebsocketAdapter participants', () => {
  const participant = (id: string): unknown => ({ user: { provider_id: id, display_name: id } });

  it.each([
    ['null', { initiating_user: null }],
    ['left out, as the server does', {}],
  ])('reports a join and a leave when the initiating user is %s', (_name, initiator) => {
    const showSessionEvent = vi.fn(() => of(undefined));
    const adapter = new InfraDfdWebsocketAdapter(
      { info: vi.fn(), warn: vi.fn(), debugComponent: vi.fn() } as unknown as Args[0],
      {} as Args[1],
      {} as Args[2],
      { showSessionEvent } as unknown as Args[3],
    );
    const participantCounts: number[] = [];
    adapter.domainEvents$.subscribe(event => {
      if (event.type === 'participants-updated') participantCounts.push(event.participants.length);
    });
    const update = (...ids: string[]): void =>
      adapter['_handleParticipantsUpdate']({
        message_type: 'participants_update',
        participants: ids.map(participant),
        ...initiator,
      } as never);

    update('host');
    showSessionEvent.mockClear();
    update('host', 'guest');
    update('host');

    expect(showSessionEvent.mock.calls).toEqual([
      ['userJoined', 'guest'],
      ['userLeft', 'guest'],
    ]);
    expect(participantCounts).toEqual([1, 2, 1]);
  });
});
