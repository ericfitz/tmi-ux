// This project uses vitest for all unit tests, with native vitest syntax.
// Do not use Jasmine or Jest, or Jasmine or Jest syntax anywhere in the project.

import '@angular/compiler';

import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { BrowserTestingModule, platformBrowserTesting } from '@angular/platform-browser/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { of } from 'rxjs';
import { vi, describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';

import { TmEditComponent } from './tm-edit.component';
import { ThreatModelService } from './services/threat-model.service';
import { ThreatModelReportService } from './services/report/threat-model-report.service';
import { LanguageService } from '../../i18n/language.service';
import { SvgCacheService } from './services/svg-cache.service';
import { FrameworkService } from '../../shared/services/framework.service';
import { ThreatModelAuthorizationService } from './services/threat-model-authorization.service';
import { CellDataExtractionService } from '../../shared/services/cell-data-extraction.service';
import { AuthorizationPrepareService } from './services/providers/authorization-prepare.service';
import { AddonService } from '../../core/services/addon.service';
import { SecurityReviewerService } from '../../shared/services/security-reviewer.service';
import { ThreatFilterStateService } from './services/threat-filter-state.service';
import { TmEditFormattingService } from './services/tm-edit-formatting.service';
import { TmEditAutoSaveService } from './services/tm-edit-auto-save.service';
import { TmDialogService } from './services/tm-dialog.service';
import { TmDocumentCrudService } from './services/tm-document-crud.service';
import { TmDiagramCrudService } from './services/tm-diagram-crud.service';
import { TmThreatCrudService } from './services/tm-threat-crud.service';
import { TmRepositoryCrudService } from './services/tm-repository-crud.service';
import { TmNoteCrudService } from './services/tm-note-crud.service';
import { TmAssetCrudService } from './services/tm-asset-crud.service';
import { LoggerService } from '../../core/services/logger.service';
import { BrandingConfigService } from '../../core/services/branding-config.service';

/**
 * #1038: hovering "Add-ons" in a row menu opens the submenu without a click,
 * so the row must be remembered when the submenu opens, not when it is clicked.
 */
describe('TmEditComponent row add-on menu', () => {
  let fixture: ComponentFixture<TmEditComponent>;
  const dialogOpen = vi.fn(() => ({ afterClosed: () => of(undefined) }));

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    // Only the template and the add-on methods are under test
    vi.spyOn(TmEditComponent.prototype, 'ngOnInit').mockImplementation(() => undefined);
    vi.spyOn(TmEditComponent.prototype, 'ngAfterViewInit').mockImplementation(() => undefined);
    vi.spyOn(TmEditComponent.prototype, 'ngOnDestroy').mockImplementation(() => undefined);

    TestBed.configureTestingModule({
      imports: [TmEditComponent, TranslocoTestingModule.forRoot({ langs: { 'en-US': {} } })],
      providers: [
        { provide: ActivatedRoute, useValue: {} },
        { provide: Router, useValue: {} },
      ],
    });
    TestBed.overrideProvider(MatDialog, { useValue: { open: dialogOpen } });
    for (const unused of [
      ThreatModelService,
      ThreatModelReportService,
      LanguageService,
      SvgCacheService,
      FrameworkService,
      ThreatModelAuthorizationService,
      CellDataExtractionService,
      AuthorizationPrepareService,
      AddonService,
      SecurityReviewerService,
      ThreatFilterStateService,
      TmEditFormattingService,
      TmEditAutoSaveService,
      TmDialogService,
      TmDocumentCrudService,
      TmDiagramCrudService,
      TmThreatCrudService,
      TmRepositoryCrudService,
      TmNoteCrudService,
      TmAssetCrudService,
    ]) {
      TestBed.overrideProvider(unused, { useValue: {} });
    }
    TestBed.overrideProvider(LoggerService, {
      useValue: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    });
    TestBed.overrideProvider(BrandingConfigService, { useValue: { timmyEnabled$: of(false) } });
    fixture = TestBed.createComponent(TmEditComponent);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('invokes the add-on on the hovered row', () => {
    const component = fixture.componentInstance;
    component.threatModel = { id: 'tm-1', name: 'TM', authorization: [] } as never;
    component.canEdit = true;
    component.addonsForRepository = [{ id: 'a1', name: 'addon-under-test' } as never];
    component.repositoriesDataSource.data = [
      { id: 'r1', name: 'repo', uri: 'https://example.com/r', type: 'git' } as never,
    ];
    fixture.detectChanges();

    const row = (fixture.nativeElement as HTMLElement).querySelector(
      '.repositories-table tr[mat-row]',
    ) as HTMLElement;
    const kebab = [...row.querySelectorAll('button')].find(b =>
      b.textContent?.includes('more_vert'),
    );
    kebab?.click();
    fixture.detectChanges();

    const menuItem = (text: string): HTMLElement =>
      [...document.querySelectorAll<HTMLElement>('[mat-menu-item]')].find(b =>
        b.textContent?.includes(text),
      ) as HTMLElement;
    menuItem('extension').dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    menuItem('addon-under-test').click();

    expect(dialogOpen).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ data: expect.objectContaining({ objectId: 'r1' }) }),
    );
  });
});
