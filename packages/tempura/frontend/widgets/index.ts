/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent } from 'vue';
import type { App } from 'vue';

export const tempuraWidgets = [
	'listenBrainz',
	'weather',
	'nestedWidget',
	'earthQuake',
	'federationJobQueue',
	'tlDigest',
] as const;

export function registerTempuraWidgets(app: App) {
	app.component('WidgetListenBrainz', defineAsyncComponent(() => import('./WidgetListenBrainz.vue')));
	app.component('WidgetWeather', defineAsyncComponent(() => import('./WidgetWeather.vue')));
	app.component('WidgetNestedWidget', defineAsyncComponent(() => import('./WidgetNestedWidget.vue')));
	app.component('WidgetEarthQuake', defineAsyncComponent(() => import('./WidgetEarthQuake.vue')));
	app.component('WidgetFederationJobQueue', defineAsyncComponent(() => import('./WidgetFederationJobQueue.vue')));
	app.component('WidgetTlDigest', defineAsyncComponent(() => import('./WidgetTlDigest.vue')));
}
