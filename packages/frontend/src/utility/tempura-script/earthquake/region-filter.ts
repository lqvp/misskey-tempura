/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import type { EarthquakeAlertData } from './types.js';

const REGION_AREA_KEYWORDS: Record<string, string[]> = {
	hokkaido: [
		'北海道', '石狩', '後志', '空知', '上川', '留萌', '宗谷', 'オホーツク', '網走', '北見',
		'十勝', '釧路', '根室', '胆振', '日高', '渡島', '檜山', '札幌', '函館', '旭川', '室蘭', '苫小牧', '帯広', '稚内',
	],
	tohoku: ['青森', '岩手', '宮城', '秋田', '山形', '福島', '津軽', '陸前', '陸中', '磐城', '会津'],
	kanto: ['茨城', '栃木', '群馬', '埼玉', '千葉', '東京', '神奈川', '伊豆諸島', '伊豆大島', '新島', '三宅島', '八丈島', '小笠原'],
	chubu: ['新潟', '富山', '石川', '福井', '山梨', '長野', '岐阜', '静岡', '愛知', '佐渡', '能登', '飛騨', '美濃', '駿河', '遠江', '伊豆半島'],
	kinki: ['三重', '滋賀', '京都府', '大阪', '兵庫', '奈良', '和歌山', '伊勢', '紀伊'],
	chugoku: ['鳥取', '島根', '岡山', '広島', '山口', '出雲', '石見', '備前', '備中', '備後', '安芸', '周防', '長門'],
	shikoku: ['徳島', '香川', '愛媛', '高知', '阿波', '讃岐', '伊予', '土佐'],
	kyushu: ['福岡', '佐賀', '長崎', '熊本', '大分', '宮崎', '鹿児島', '沖縄', '奄美', '壱岐', '対馬', '種子島', '屋久島'],
};

function regionsFromWarnArea(data: EarthquakeAlertData): Set<string> {
	const regions = new Set<string>();
	for (const area of data.WarnArea) {
		for (const [region, keywords] of Object.entries(REGION_AREA_KEYWORDS)) {
			if (keywords.some(keyword => area.Chiiki.includes(keyword))) {
				regions.add(region);
			}
		}
	}
	return regions;
}

/**
 * 地域フィルタリング: 設定された地域に関する地震のみ通知する。
 * 警戒地域が判別できる場合は震源地ではなく警戒地域を優先し、
 * 判別できない場合だけ従来の震源座標による大まかな判定へフォールバックする。
 */
export function passesRegionFilter(data: EarthquakeAlertData): boolean {
	if (!prefer.s.enableEarthquakeWarningRegionFilter) {
		return true;
	}

	const selectedRegions = prefer.s.earthquakeWarningRegionFilter || [];
	if (selectedRegions.length === 0) {
		return true;
	}

	const warnedRegions = regionsFromWarnArea(data);
	if (warnedRegions.size > 0) {
		return selectedRegions.some(region => warnedRegions.has(region));
	}

	const region = getRegionFromCoordinates(data.Latitude, data.Longitude);
	return selectedRegions.includes(region);
}

/**
 * 座標から日本の地域を大まかに判定するフォールバック。
 * 警戒区域の文字列が使えない場合だけ使う簡易判定で、厳密な行政区域境界ではない。
 */
export function getRegionFromCoordinates(latitude: number, longitude: number): string {
	if (latitude >= 41.5) return 'hokkaido';
	if (latitude >= 38.0) return 'tohoku';
	if (latitude >= 35.0 && latitude < 38.0 && longitude >= 138.5) return 'kanto';
	if (latitude >= 35.0 && latitude < 38.0 && longitude < 138.5) return 'chubu';
	if (latitude >= 33.5 && latitude < 35.0 && longitude >= 135.0) return 'kinki';
	if (latitude >= 33.5 && latitude < 35.0 && longitude < 135.0) return 'chugoku';
	if (latitude >= 32.0 && latitude < 33.5) return 'shikoku';
	return 'kyushu';
}
