/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';

/** 地震系通知を日本語音声で読み上げる。音声合成に失敗しても通知本体は落とさない。 */
export function speakAlert(message: string): void {
	try {
		window.speechSynthesis.cancel();

		const utterance = new SpeechSynthesisUtterance(message.replace(/\n/g, '、'));
		utterance.lang = 'ja-JP';
		utterance.rate = prefer.s.earthquakeWarningTtsRate || 1.0;
		utterance.pitch = 0.9;

		const selectedVoiceURI = prefer.s.earthquakeWarningTtsVoice;
		if (selectedVoiceURI) {
			const voice = window.speechSynthesis.getVoices().find(candidate => candidate.voiceURI === selectedVoiceURI);
			if (voice) utterance.voice = voice;
		}

		window.speechSynthesis.speak(utterance);
	} catch (error) {
		console.error('Speech synthesis error:', error);
	}
}
