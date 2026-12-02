/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { toast } from '@/os.js';
import { playEarthquakeSound } from '@/utility/sound.js';
import { speakAlert } from './tts.js';
import type { earthquakeSoundTypes } from '@/utility/sound.js';

type DeliveryOptions = {
	toastPrefix?: string;
	ttsPrefix?: string;
};

function playSound(soundType: keyof typeof earthquakeSoundTypes): void {
	if (!prefer.s.earthquakeWarningSound) return;
	try {
		playEarthquakeSound(soundType).catch(error => {
			console.error('Failed to play earthquake sound', error);
		});
	} catch (error) {
		console.error('Error determining sound type:', error);
	}
}

/** 地震・津波系通知の sound/toast/TTS 配送を1箇所に揃える。 */
export function deliverEarthquakeNotification(
	message: string,
	soundType: keyof typeof earthquakeSoundTypes,
	options: DeliveryOptions = {},
): void {
	playSound(soundType);
	toast(`${options.toastPrefix ?? ''}${message}`, { duration: prefer.s.earthquakeWarningToastDuration || 10000 });

	if (prefer.s.enableEarthquakeWarningTts) {
		speakAlert(`${options.ttsPrefix ?? options.toastPrefix ?? ''}${message}`);
	}
}
