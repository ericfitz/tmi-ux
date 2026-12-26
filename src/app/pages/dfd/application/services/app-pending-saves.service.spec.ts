import '@angular/compiler';
import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { AppPendingSavesService } from './app-pending-saves.service';

describe('AppPendingSavesService', () => {
  it('waits for every save of the diagram, failed or not, and no other diagram', () => {
    const saves = new AppPendingSavesService();
    const [first, second, other] = [new Subject(), new Subject(), new Subject()];
    saves.track('a', first);
    saves.track('a', second);
    saves.track('b', other);
    const saved = vi.fn();
    saves.whenSaved('a').subscribe(saved);

    first.complete();
    expect(saved).not.toHaveBeenCalled();
    second.error(new Error('connection lost'));
    expect(saved).toHaveBeenCalledTimes(1);
  });
});
