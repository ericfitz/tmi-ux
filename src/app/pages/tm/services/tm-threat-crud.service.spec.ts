import '@angular/compiler';

import { of } from 'rxjs';
import { vi, describe, it, expect, beforeEach } from 'vitest';

import { TmThreatCrudService } from './tm-threat-crud.service';
import type { Threat } from '../models/threat-model.model';

describe('TmThreatCrudService', () => {
  let service: TmThreatCrudService;
  let threatModelService: {
    getThreatsForThreatModel: ReturnType<typeof vi.fn>;
    createThreat: ReturnType<typeof vi.fn>;
    updateThreat: ReturnType<typeof vi.fn>;
    deleteThreat: ReturnType<typeof vi.fn>;
    updateThreatMetadata: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    threatModelService = {
      getThreatsForThreatModel: vi.fn().mockReturnValue(of({ threats: [{ id: 't1' }], total: 1 })),
      createThreat: vi.fn().mockReturnValue(of({ id: 't9' })),
      updateThreat: vi.fn().mockReturnValue(of({ id: 't1', name: 'New' })),
      deleteThreat: vi.fn().mockReturnValue(of(true)),
      updateThreatMetadata: vi.fn().mockReturnValue(of([{ key: 'k', value: 'v' }])),
    };
    service = new TmThreatCrudService(threatModelService as never);
  });

  describe('buildThreatListParams', () => {
    it('builds limit/offset only when there is no sort or filter', () => {
      const params = service.buildThreatListParams({
        pageIndex: 1,
        pageSize: 20,
        sortActive: '',
        sortDirection: '',
        filters: {
          name: '',
          severities: [],
          statuses: [],
          priorities: [],
          threatTypes: [],
          mitigated: null,
        },
      });
      expect(params).toEqual({ limit: 20, offset: 20 });
    });

    it('adds sort as "active:direction" and trims the name filter', () => {
      const params = service.buildThreatListParams({
        pageIndex: 0,
        pageSize: 10,
        sortActive: 'severity',
        sortDirection: 'desc',
        filters: {
          name: '  sql  ',
          severities: ['high'],
          statuses: [],
          priorities: [],
          threatTypes: [],
          mitigated: false,
        },
      });
      expect(params).toMatchObject({
        limit: 10,
        offset: 0,
        sort: 'severity:desc',
        name: 'sql',
        severity: ['high'],
        mitigated: false,
      });
    });
  });

  describe('loadThreats', () => {
    it('passes the built params to getThreatsForThreatModel', () => {
      service
        .loadThreats('tm1', {
          pageIndex: 0,
          pageSize: 20,
          sortActive: '',
          sortDirection: '',
          filters: {
            name: '',
            severities: [],
            statuses: [],
            priorities: [],
            threatTypes: [],
            mitigated: null,
          },
        })
        .subscribe();
      expect(threatModelService.getThreatsForThreatModel).toHaveBeenCalledWith('tm1', {
        limit: 20,
        offset: 0,
      });
    });

    it('emits threats and total, defaulting both when omitted', () => {
      threatModelService.getThreatsForThreatModel.mockReturnValue(of({}));
      let result: { threats: Threat[]; total: number } | undefined;
      service
        .loadThreats('tm1', {
          pageIndex: 0,
          pageSize: 20,
          sortActive: '',
          sortDirection: '',
          filters: {
            name: '',
            severities: [],
            statuses: [],
            priorities: [],
            threatTypes: [],
            mitigated: null,
          },
        })
        .subscribe(r => (result = r));
      expect(result).toEqual({ threats: [], total: 0 });
    });
  });

  describe('createThreat', () => {
    it('sends null for missing severity/status, defaults mitigated and copies defined optional fields', () => {
      service.createThreat('tm1', { name: 'N', score: 5 }).subscribe();
      expect(threatModelService.createThreat).toHaveBeenCalledWith('tm1', {
        name: 'N',
        description: undefined,
        severity: null,
        threat_type: [],
        mitigated: false,
        status: null,
        metadata: [],
        score: 5,
      });
    });
  });

  describe('updateThreat', () => {
    it('falls back to the existing threat severity/threat_type and emits the updated threat', () => {
      let updated: Threat | undefined;
      service
        .updateThreat('tm1', { id: 't1', severity: 'low', threat_type: ['Spoofing'] } as never, {
          name: 'New',
        })
        .subscribe(t => (updated = t));
      expect(threatModelService.updateThreat).toHaveBeenCalledWith('tm1', 't1', {
        name: 'New',
        severity: 'low',
        threat_type: ['Spoofing'],
      });
      expect(updated).toEqual({ id: 't1', name: 'New' });
    });

    it('sends a null severity through rather than falling back to the existing one', () => {
      service
        .updateThreat('tm1', { id: 't1', severity: 'low', threat_type: [] } as never, {
          name: 'New',
          severity: null,
        })
        .subscribe();
      expect(threatModelService.updateThreat).toHaveBeenCalledWith(
        'tm1',
        't1',
        expect.objectContaining({ severity: null }),
      );
    });
  });

  describe('updateThreat full-replacement body (#1082)', () => {
    const existing = {
      id: 't1',
      threat_model_id: 'tm1',
      created_at: '2026-01-01T00:00:00Z',
      modified_at: '2026-01-02T00:00:00Z',
      alias: 3,
      auto_generated: false,
      name: 'Old',
      description: 'old desc',
      severity: 'high',
      threat_type: ['Spoofing'],
      asset_id: 'a1',
      diagram_id: 'd1',
      cell_id: 'c1',
      score: 7.5,
      priority: 'p1',
      mitigated: false,
      status: 'open',
      mitigation: 'old mitigation',
      issue_uri: 'https://example.test/1',
      include_in_report: true,
      timmy_enabled: true,
      cwe_id: ['CWE-79'],
      cvss: [{ vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', score: 9.8 }],
      ssvc: {
        vector: 'SSVCv2/E:A/A:Y/T:T/P:S/B:A/M:H/D:A/',
        decision: 'Act',
        methodology: 'Supplier',
      },
      metadata: [{ key: 'k', value: 'v' }],
    } as unknown as Threat;

    const sentBody = (): Record<string, unknown> =>
      JSON.parse(JSON.stringify(threatModelService.updateThreat.mock.calls[0][2])) as Record<
        string,
        unknown
      >;

    it('keeps every writable field the dialog result does not carry', () => {
      service.updateThreat('tm1', existing, { name: 'New' }).subscribe();
      expect(sentBody()).toEqual({
        name: 'New',
        description: 'old desc',
        severity: 'high',
        threat_type: ['Spoofing'],
        asset_id: 'a1',
        diagram_id: 'd1',
        cell_id: 'c1',
        score: 7.5,
        priority: 'p1',
        mitigated: false,
        status: 'open',
        mitigation: 'old mitigation',
        issue_uri: 'https://example.test/1',
        include_in_report: true,
        timmy_enabled: true,
        cwe_id: ['CWE-79'],
        cvss: [{ vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', score: 9.8 }],
        ssvc: {
          vector: 'SSVCv2/E:A/A:Y/T:T/P:S/B:A/M:H/D:A/',
          decision: 'Act',
          methodology: 'Supplier',
        },
      });
    });

    it('sends the dialog values, including cleared ones, over the existing ones', () => {
      service
        .updateThreat('tm1', existing, {
          name: 'New',
          mitigation: 'new mitigation',
          asset_id: null as never,
          timmy_enabled: false,
          include_in_report: false,
        })
        .subscribe();
      expect(sentBody()).toEqual(
        expect.objectContaining({
          mitigation: 'new mitigation',
          asset_id: null,
          timmy_enabled: false,
          include_in_report: false,
        }),
      );
    });

    it('never sends server-managed fields or metadata', () => {
      service.updateThreat('tm1', existing, { name: 'New' }).subscribe();
      const keys = Object.keys(sentBody());
      for (const key of [
        'id',
        'threat_model_id',
        'created_at',
        'modified_at',
        'alias',
        'auto_generated',
        'metadata',
      ]) {
        expect(keys).not.toContain(key);
      }
    });
  });

  describe('deleteThreat', () => {
    it('calls deleteThreat and emits the success boolean', () => {
      let ok: boolean | undefined;
      service.deleteThreat('tm1', 't1').subscribe(v => (ok = v));
      expect(threatModelService.deleteThreat).toHaveBeenCalledWith('tm1', 't1');
      expect(ok).toBe(true);
    });
  });

  describe('updateThreatMetadata', () => {
    it('forwards updateThreatMetadata', () => {
      let meta: unknown;
      service.updateThreatMetadata('tm1', 't1', []).subscribe(m => (meta = m));
      expect(threatModelService.updateThreatMetadata).toHaveBeenCalledWith('tm1', 't1', []);
      expect(meta).toEqual([{ key: 'k', value: 'v' }]);
    });
  });
});
