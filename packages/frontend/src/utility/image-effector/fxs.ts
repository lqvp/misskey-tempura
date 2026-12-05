/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as checker from '@/utility/image-compositor-functions/checker.js';
import * as chromaticAberration from '@/utility/image-compositor-functions/chromaticAberration.js';
import * as colorAdjust from '@/utility/image-compositor-functions/colorAdjust.js';
import * as colorClamp from '@/utility/image-compositor-functions/colorClamp.js';
import * as colorClampAdvanced from '@/utility/image-compositor-functions/colorClampAdvanced.js';
import * as distort from '@/utility/image-compositor-functions/distort.js';
import * as polkadot from '@/utility/image-compositor-functions/polkadot.js';
import * as tearing from '@/utility/image-compositor-functions/tearing.js';
import * as grayscale from '@/utility/image-compositor-functions/grayscale.js';
import * as invert from '@/utility/image-compositor-functions/invert.js';
import * as mirror from '@/utility/image-compositor-functions/mirror.js';
import * as stripe from '@/utility/image-compositor-functions/stripe.js';
import * as threshold from '@/utility/image-compositor-functions/threshold.js';
import * as zoomLines from '@/utility/image-compositor-functions/zoomLines.js';
import * as blockNoise from '@/utility/image-compositor-functions/blockNoise.js';
import * as fill from '@/utility/image-compositor-functions/fill.js';
import * as blur from '@/utility/image-compositor-functions/blur.js';
import * as pixelate from '@/utility/image-compositor-functions/pixelate.js';
import type { ImageCompositorFunction } from '@/lib/ImageCompositor.js';
import type { ImageEffectorUiDefinition } from '@/utility/image-effector/ImageEffector.js';

export const FXS = {
	checker,
	chromaticAberration,
	colorAdjust,
	colorClamp,
	colorClampAdvanced,
	distort,
	polkadot,
	tearing,
	grayscale,
	invert,
	mirror,
	stripe,
	threshold,
	zoomLines,
	blockNoise,
	fill,
	blur,
	pixelate,
} as const satisfies Record<string, {
	readonly fn: ImageCompositorFunction<any>;
	readonly uiDefinition: ImageEffectorUiDefinition<any>;
}>;
