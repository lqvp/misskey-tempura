/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { htmlSafeJsonStringify } from '@/misc/json-stringify-html-safe.js';
import { comment } from '@/server/web/views/_.js';
import type { CommonProps } from '@/server/web/views/_.js';
import { Splash } from '@/server/web/views/_splash.js';
import type { PropsWithChildren, Children } from '@kitajs/html';

export function BaseEmbed(props: PropsWithChildren<CommonProps<{
	title?: string;
	noindex?: boolean;
	desc?: string;
	img?: string;
	serverErrorImageUrl?: string;
	infoImageUrl?: string;
	notFoundImageUrl?: string;
	youBlockedImageUrl?: string;
	customSplashText?: string[] | null;
	metaJson?: string;
	embedCtxJson?: string;

	titleSlot?: Children;
	metaSlot?: Children;
}>>) {
	const now = Date.now();

	// 変数名をsafeで始めることでエラーをスキップ
	const safeMetaJson = props.metaJson;
	const safeBootConfigJson = htmlSafeJsonStringify({
		version: props.version,
		clientEntry: props.frontendEmbedViteFiles?.entryJs ?? null,
		langs: props.langs,
	});
	const safeEmbedCtxJson = props.embedCtxJson;

	return (
		<>
			{'<!DOCTYPE html>'}
			{comment}
			<html>
				<head>
					<meta charset="UTF-8" />
					<meta name="application-name" content="Misskey" />
					<meta name="referer" content="origin" />
					<meta name="theme-color" content={props.themeColor ?? '#86b300'} />
					<meta name="theme-color-orig" content={props.themeColor ?? '#86b300'} />
					<meta property="og:site_name" content={props.instanceName || 'Misskey'} />
					<meta property="instance_url" content={props.instanceUrl} />
					<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
					<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no" />
					<link rel="icon" href={props.icon ?? '/favicon.ico'} />
					<link rel="apple-touch-icon" href={props.appleTouchIcon ?? '/apple-touch-icon.png'} />

					{props.frontendEmbedViteFiles == null ? <script type="module" src="/embed_vite/@vite/client"></script> : null}

					{(props.frontendEmbedViteFiles?.css ?? []).map((href) => (
						<link rel="stylesheet" href={`/embed_vite/${href}`} />
					))}

					{props.titleSlot ?? <title safe>{props.title || 'Misskey'}</title>}

					{props.metaSlot}

					<meta name="robots" content="noindex" />

					{props.frontendEmbedBootloaderCss != null ? <style safe>{props.frontendEmbedBootloaderCss}</style> : <link rel="stylesheet" href="/embed_vite/loader/style.css" />}

					<script type="application/json" id="misskey_boot_config">{safeBootConfigJson}</script>

					{safeMetaJson != null ? <script type="application/json" id="misskey_meta" data-generated-at={now}>{safeMetaJson}</script> : null}
					{safeEmbedCtxJson != null ? <script type="application/json" id="misskey_embedCtx" data-generated-at={now}>{safeEmbedCtxJson}</script> : null}

					<script src={`/embed_vite/loader/boot.js?v=${props.frontendEmbedBootloaderHash ?? props.version}`}></script>
				</head>
				<body>
					<noscript>
						<p>
							JavaScriptを有効にしてください<br />
							Please turn on your JavaScript
						</p>
					</noscript>
					<Splash icon={props.icon} customSplashText={props.customSplashText} />
					{props.children}
				</body>
			</html>
		</>
	);
}

