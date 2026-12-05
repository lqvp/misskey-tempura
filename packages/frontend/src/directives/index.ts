/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { App, Directive } from 'vue';

import { userPreviewDirective } from '@/directives/user-preview.js';
import { getSizeDirective } from '@/directives/get-size.js';
import { rippleDirective } from '@/directives/ripple.js';
import { tooltipDirective } from '@/directives/tooltip.js';
import { hotkeyDirective } from '@/directives/hotkey.js';
import { appearDirective } from '@/directives/appear.js';
import { animDirective } from '@/directives/anim.js';
import { clickAnimeDirective } from '@/directives/click-anime.js';
import { panelDirective } from '@/directives/panel.js';
import { adaptiveBorderDirective } from '@/directives/adaptive-border.js';
import { adaptiveBgDirective } from '@/directives/adaptive-bg.js';
import { autosizeDirective } from '@tempura/frontend/directives/autosize.js';

export default function(app: App) {
	for (const [key, value] of Object.entries(directives)) {
		app.directive(key, value);
	}
}

export const directives = {
	'userPreview': userPreviewDirective,
	'user-preview': userPreviewDirective,
	'get-size': getSizeDirective,
	'ripple': rippleDirective,
	'tooltip': tooltipDirective,
	'hotkey': hotkeyDirective,
	'appear': appearDirective,
	'anim': animDirective,
	'click-anime': clickAnimeDirective,
	'panel': panelDirective,
	'adaptive-border': adaptiveBorderDirective,
	'adaptive-bg': adaptiveBgDirective,
	'autosize': autosizeDirective,
} as Record<string, Directive>;

declare module 'vue' {
	export interface GlobalDirectives {
		vUserPreview: typeof userPreviewDirective;
		vGetSize: typeof getSizeDirective;
		vRipple: typeof rippleDirective;
		vTooltip: typeof tooltipDirective;
		vHotkey: typeof hotkeyDirective;
		vAppear: typeof appearDirective;
		vAnim: typeof animDirective;
		vClickAnime: typeof clickAnimeDirective;
		vPanel: typeof panelDirective;
		vAdaptiveBorder: typeof adaptiveBorderDirective;
		vAdaptiveBg: typeof adaptiveBgDirective;
		vAutosize: typeof autosizeDirective;
	}
}
