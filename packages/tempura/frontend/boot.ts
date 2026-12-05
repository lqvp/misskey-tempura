/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { applyFont } from './features/appearance/font.js';
import { initTempuraCustomCursor } from './features/appearance/custom-cursor.js';

export function applyTempuraFont(fontname: string | null) {
	applyFont(fontname);
}

export function initTempuraMainBootHooks(options: {
	userId: string | null;
	enableEarthquakeWarning: boolean;
}) {
	initTempuraCustomCursor();

	if (options.userId != null) {
		const meId = options.userId;
		void import('./utility/tempura-script/tl-digest/activity.js')
			.then(({ initTlDigestActivity }) => initTlDigestActivity(meId))
			.catch((error: unknown) => {
				console.error('Failed to load the TL digest activity tracker', error);
			});
	}

	if (options.enableEarthquakeWarning) {
		void import('./utility/tempura-script/earthquake-warning.js')
			.then(({ initEarthquakeWarning }) => initEarthquakeWarning())
			.catch((error: unknown) => {
				console.error('Failed to load the earthquake warning module', error);
			});
	}
}
