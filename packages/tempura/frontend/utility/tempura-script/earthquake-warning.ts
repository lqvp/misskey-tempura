/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * 地震速報警告機能の公開エントリポイント。
 * 実装は `./earthquake/` 以下で、validation / event tracking / delivery / Wolfx socket /
 * feed ごとの snapshot baseline に分けて管理する。
 */
export * from '@tempura/frontend/utility/tempura-script/earthquake/index.js';
