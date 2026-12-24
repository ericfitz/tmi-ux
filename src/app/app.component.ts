/**
 * Root Application Component
 *
 * This is the main application component that serves as the root of the Angular application.
 * It provides the core layout structure and manages global application state.
 *
 * Key functionality:
 * - Renders the main application layout with navbar, router outlet, and footer
 * - Switches to a full-bleed layout (no width cap, no footer, fills the viewport)
 *   for routes that declare `data: { fullBleed: true }`, such as the DFD editor
 * - Manages global authentication state and user profile information
 * - Initializes the dependency injection system for dynamic material loading
 * - Provides logging for application startup and authentication events
 * - Handles user logout functionality
 * - Subscribes to authentication and user profile changes
 */

import { CommonModule } from '@angular/common';
import { Component, Injector, ChangeDetectionStrategy, Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRouteSnapshot, NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';

import { FooterComponent } from './core/components/footer/footer.component';
import { setInjector } from './core/utils/dynamic-material-loader.util';
import { NavbarComponent } from './core/components/navbar/navbar.component';
import { SessionManagerService } from './auth/services/session-manager.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, CommonModule, NavbarComponent, FooterComponent],
  templateUrl: './app.component.html',
  // Must stay CheckAlways. This component hosts the <router-outlet>, so every
  // routed page renders inside its view. Under OnPush, a change-detection tick
  // starts at this (clean) component and prunes the entire subtree, so a routed
  // CheckAlways page that mutates state from an async callback — an HTTP
  // subscribe, setTimeout, Promise.then — updates its model but never repaints.
  // That produced hung loading spinners across the admin pages and the login
  // page; it looked intermittent only because the navbar's async pipes
  // transiently mark this component dirty and let a full traversal through.
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './app.component.scss',
})
// SEM@4ed130a60616a970c685c78ff132b21800f7ae3b: root application shell; bootstraps injector and session manager (mutates shared state)
export class AppComponent {
  title = 'TMI: Threat Modeling Improved';

  /** True while the active route asks for the full-bleed layout. */
  readonly fullBleed: Signal<boolean>;

  // SEM@3903a03b300b2abc9dee4a0db1c8c5ef2d92be40: register the DI injector and initialize the session manager (mutates shared state)
  constructor(
    injector: Injector,
    // Injected only to construct it: its constructor starts session monitoring.
    _sessionManager: SessionManagerService,
    router: Router,
  ) {
    // Set the injector for dynamic material loading
    setInjector(injector);

    this.fullBleed = toSignal(
      router.events.pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        map(() => isFullBleedRoute(router.routerState.snapshot.root)),
      ),
      { initialValue: isFullBleedRoute(router.routerState.snapshot.root) },
    );
  }
}

/**
 * Whether any route on the active branch declares `data.fullBleed === true`.
 * Walks from the root snapshot down the primary child chain.
 */
export function isFullBleedRoute(root: ActivatedRouteSnapshot): boolean {
  let route: ActivatedRouteSnapshot | null = root;
  while (route) {
    if (route.data?.['fullBleed'] === true) {
      return true;
    }
    route = route.firstChild;
  }
  return false;
}
