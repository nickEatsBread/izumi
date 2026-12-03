import { get } from 'svelte/store'
import { invokeNativeHttp } from '$lib/net/http'
import {
  anilistToken, anilistClientId, anilistUserName, anilistUserAvatar,
  connectedTrackerProviders, forgetTrackerConnection, recordTrackerConnection,
} from './config'
import { anilistUser } from '$lib/anilist/account'
import { captureLogin } from './oauth'

/** One AniList GraphQL request, over the pooled native client like the app's other AniList traffic
 *  (anilist/client.ts): the HTTP plugin opened a fresh connection for each of these. */
async function graphql<T>(query: string, variables?: Record<string, unknown>, token?: string | null): Promise<T> {
  const r = await invokeNativeHttp<{ status: number; body: string }>('http_post', {
    url: 'https://graphql.anilist.co',
    body: JSON.stringify({ query, variables }),
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  }, { timeoutMs: 15_000 })
  return JSON.parse(r.body) as T
}

export async function connectAniList() {
  const connectedBefore = connectedTrackerProviders()
  if (!anilistClientId) throw new Error('Missing AniList Client ID (set PUBLIC_ANILIST_CLIENT_ID in .env.local).')
  // Implicit grant takes only client_id + response_type; AniList redirects to the URL registered in
  // the client settings (which must equal PUBLIC_OAUTH_REDIRECT_URI). Sending redirect_uri here is rejected with
  // unsupported_grant_type.
  const authUrl = `https://anilist.co/api/v2/oauth/authorize?client_id=${anilistClientId}&response_type=token`
  const u = await captureLogin(authUrl, 'AniList')
  const frag = new URLSearchParams(u.hash.replace(/^#/, ''))
  const token = frag.get('access_token') ?? u.searchParams.get('access_token')
  if (!token) throw new Error('No access token in redirect.')
  anilistToken.set(token)
  recordTrackerConnection('anilist', connectedBefore)
  await refreshAniListViewer(token)
  if (!get(anilistUserName)) anilistUserName.set('AniList user')
}

// Pull the signed-in viewer's name + avatar with the OAuth token and persist them,
// so the sidebar shows the real profile picture rather than just the name initial.
export async function refreshAniListViewer(token = get(anilistToken)): Promise<void> {
  if (!token) return
  try {
    const v = (await graphql<{ data?: { Viewer?: { name?: string; avatar?: { large?: string; medium?: string } } } }>(
      'query { Viewer { name avatar { large medium } } }', undefined, token)).data?.Viewer
    if (!v) return
    if (v.name) anilistUserName.set(v.name)
    anilistUserAvatar.set(v.avatar?.large ?? v.avatar?.medium ?? '')
  }
  catch { /* keep whatever's cached */ }
}

// Resolve the sidebar avatar: the OAuth viewer if connected, otherwise the PUBLIC
// avatar of a manually-entered (read-only) AniList username. Safe no-op if neither.
export async function refreshAniListAvatar(): Promise<void> {
  const token = get(anilistToken)
  if (token) { await refreshAniListViewer(token); return }
  const manual = get(anilistUser)
  if (!manual) return
  try {
    const a = (await graphql<{ data?: { User?: { avatar?: { large?: string; medium?: string } } } }>(
      'query ($n: String) { User(name: $n) { avatar { large medium } } }', { n: manual })).data?.User?.avatar
    anilistUserAvatar.set(a?.large ?? a?.medium ?? '')
  }
  catch { /* ignore */ }
}

export function disconnectAniList() {
  anilistToken.set(null)
  anilistUserName.set('')
  anilistUserAvatar.set('')
  forgetTrackerConnection('anilist')
}
