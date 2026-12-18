import { companionRestorePending } from '$lib/companion/restore-state'
import { discoveryQueueFeedback } from "$lib/recommendations/discovery-queue";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { get, writable } from "svelte/store";
import { persisted } from "svelte-persisted-store";
import { anilistToken } from "$lib/anilist/auth";
import { kitsuToken, malToken, simklToken } from "$lib/trackers/config";
// Durable stores only: an incognito overlay change must not schedule a device-sync push (and
// exportJson reads the durable stores anyway, so pushing on overlay edits would be pure noise).
import { durableHistory } from "$lib/player/history";
import { durablePositions } from "$lib/player/progress";
import { episodeSourceOrigins, sourceOrigins } from "$lib/player/source-origin";
import { localLibrary } from "$lib/library/local-lists";
import { seriesTrackPreferences } from "$lib/player/track-preferences";
import { sceneBookmarkRecords } from "$lib/player/scene-bookmarks";
import { exportWatchBundle, importJson } from "$lib/player/history-io";
import { libraryStorageReady, flushLibraryStorage } from '$lib/storage/library-db'
import {
  applyManualSnapshot,
  createManualSnapshot,
  parseManualSnapshot,
} from "./manual";
import type {
  ManualDevice,
  NearbyDevice,
  PairingWindow,
  SyncRecord,
  SyncStatus,
} from "./types";
import {
  collectSyncMembers,
  fallbackDeviceName,
  presenceName,
  type SyncMember,
} from "./members";
import {
  checkCloudflareWorkerUpdate,
  triggerCloudflareWorkerUpdate,
  workerUpdateFeedback,
  cloudflareSetupSecret,
  cloudflareSyncConfig,
  cloudflareWorkerUpdateAvailable,
  createCloudflareCompanionEnrollment,
  createCloudflareCompanionPairing,
  createCloudflareInvite,
  claimCloudflareWorker,
  disableCloudflareSync,
  enableCloudflareSync,
  generateCloudflareSetupSecret,
  getCloudflareSyncStatus,
  joinCloudflareInvite,
  leaveCloudflareSync,
  publishCloudflareCompanionSnapshot,
  readCloudflareCompanionProgress,
  readCloudflareRecords,
  removeCloudflareCompanionPairing,
  revokeCloudflareCompanionTransport,
  startCloudflareWorkerUpdateChecks,
  syncProvider,
  writeCloudflareRecord,
} from './cloudflare'
import { isCompanionSnapshot, type CompanionHomeSnapshot } from '$lib/companion/protocol'
import { activeProfileId, activeProfileLocked, profileSwitcherOpen, profileHousehold, profilesEnabled, mergeRemoteProfiles } from '$lib/profiles/store'
import { assertHouseholdAction } from '$lib/profiles/household-gate'
import { watchCategory, watchPayloadForProfile } from './profile-scope'

// All playback stores bind at module initialization. Keep that identity even in the brief window
// between selecting another profile and the shell reloading.
const syncProfileId = get(activeProfileId)
export const profileSyncError = writable('')
export const watchSyncError = writable('')

export {
  checkCloudflareWorkerUpdate,
  triggerCloudflareWorkerUpdate,
  workerUpdateFeedback,
  cloudflareSetupSecret,
  cloudflareSyncConfig,
  cloudflareWorkerUpdateAvailable,
  createCloudflareCompanionEnrollment,
  createCloudflareCompanionPairing,
  createCloudflareInvite,
  claimCloudflareWorker,
  generateCloudflareSetupSecret,
  joinCloudflareInvite,
  publishCloudflareCompanionSnapshot,
  readCloudflareCompanionProgress,
  removeCloudflareCompanionPairing,
  revokeCloudflareCompanionTransport,
  syncProvider,
}
export type { CloudflareCompanionProgress, CloudflareCompanionTransport } from './cloudflare'

export async function setSyncProvider(provider: 'iroh' | 'cloudflare'): Promise<void> {
  if (provider === get(syncProvider)) return
  if (provider === 'cloudflare') {
    // Selecting the hosted provider must also stop the persisted native listener; otherwise an old
    // Iroh room could remain reachable even though the UI says Cloudflare is active.
    await invoke<void>('sync_disable').catch(() => {})
  }
  syncProvider.set(provider)
}

export type { SyncMember }

export const syncDeviceName = persisted<string>("sync-device-name", "");

export const trackersOwnProgress = () => !!get(anilistToken) || !!get(malToken) || !!get(kitsuToken) || !!get(simklToken);
export const getSyncStatus = () => get(syncProvider) === 'cloudflare'
  ? getCloudflareSyncStatus()
  : invoke<SyncStatus>("sync_status");
export const getSyncRelayConfig = () => invoke<{ customUrl?: string | null }>("sync_relay_config");
export const setSyncRelay = (customUrl?: string | null) =>
  invoke<void>("sync_set_relay", { customUrl: customUrl?.trim() || null });
export const enableDeviceSync = async () => {
  if (get(syncProvider) === 'cloudflare') return enableCloudflareSync()
  return invoke<void>("sync_enable")
}
export const disableDeviceSync = async () => {
  if (get(syncProvider) === 'cloudflare') return disableCloudflareSync()
  return invoke<void>("sync_disable")
}
export const createSyncGroup = () => invoke<string>("sync_create");
export const joinSyncGroup = (ticket: string) =>
  invoke<void>("sync_join", { ticket });
export const leaveSyncGroup = () => get(syncProvider) === 'cloudflare'
  ? leaveCloudflareSync()
  : invoke<void>("sync_leave");
export const listNearbyDevices = () => get(syncProvider) === 'cloudflare'
  ? Promise.resolve([] as NearbyDevice[])
  : invoke<NearbyDevice[]>("sync_nearby_list");
export const openNearbyPairing = () => get(syncProvider) === 'cloudflare'
  ? Promise.reject(new Error('Nearby pairing is only available with peer-to-peer sync.'))
  : invoke<PairingWindow>("sync_pairing_open");
export const respondToPairRequest = (requestId: string, approved: boolean) =>
  invoke<void>("sync_pair_respond", { requestId, approved });

export async function joinNearbyDevice(endpointId: string): Promise<void> {
  const status = await getSyncStatus();
  if (status.state !== "ready") throw new Error("Sync is still starting.");
  await invoke<void>("sync_pair_nearby", {
    endpointId,
    deviceName: get(syncDeviceName) || pairingDeviceName(status.endpointId),
  });
}

function pairingDeviceName(endpointId: string): string {
  return `${navigator.platform || "Izumi"} - ${endpointId.slice(0, 6)}`;
}

/** Advertise this empty device so one that already holds a room can send its setup over. The
 *  mirror of `openNearbyPairing`, and the direction first-run needs: setup starts on the new
 *  device, not by walking to the old one. */
export const openAdoptWindow = () => get(syncProvider) === 'cloudflare'
  ? Promise.reject(new Error('Setting up from another device needs peer-to-peer sync.'))
  : invoke<PairingWindow>("sync_adopt_open");

/** Send this device's room to a new one waiting for it. The setup is the same data as a household
 *  backup, so a restricted profile needs a grant from authorizeHousehold('send-setup') first. */
export async function offerSetupToDevice(endpointId: string): Promise<void> {
  assertHouseholdAction('send-setup');
  let status = await getSyncStatus();
  if (status.state !== "ready") throw new Error("Sync is still starting.");
  // Someone pairing a second device for the first time has never made a room, and a device with
  // no room has no ticket to hand over. Creating one here is what `allowNearby` already does for
  // the opposite direction — without it, the commonest case of all fails on a native error.
  if (!status.paired) {
    await createSyncGroup();
    status = await getSyncStatus();
    if (status.state !== "ready") throw new Error("Sync is still starting.");
  }
  await invoke<void>("sync_offer_nearby", {
    endpointId,
    deviceName: get(syncDeviceName) || pairingDeviceName(status.endpointId),
  });
}

type SyncCategory = "watch" | "manual" | "presence" | "companion" | "profiles" | `watch-${string}`

/** Resolves with the written payload's content hash under device sync. */
async function write(category: SyncCategory, payload: string): Promise<string | undefined> {
  if (get(syncProvider) === 'cloudflare') { await writeCloudflareRecord(category, payload); return undefined }
  return invoke<string>("sync_write", { category, payload });
}

/** `skip`: content hashes already merged here, which device sync leaves out of the answer. */
async function read(category: SyncCategory, skip: string[] = []) {
  if (get(syncProvider) === 'cloudflare') return readCloudflareRecords(category)
  return invoke<SyncRecord[]>("sync_read", { category, skip });
}

// The watch records already merged here (and this device's own last one), by device: each is over
// a megabyte, and receiving and merging all of them again held the page for a frame of ~170 ms on
// every launch even when no device had watched anything since. Kept per category and per whether
// history was merged too, so connecting or leaving a tracker merges them again.
const mergedWatchRecords = persisted<Record<string, Record<string, string>>>("sync-merged-watch-v1", {});
const mergedKey = (category: string, includeHistory: boolean) => `${category}:${includeHistory ? 'history' : 'positions'}`
function rememberMerged(key: string, deviceId: string, hash: string | undefined) {
  if (hash) mergedWatchRecords.update((all) => ({ ...all, [key]: { ...all[key], [deviceId]: hash } }));
}

/** Materialized TV data follows whichever sync provider owns this group; provider/catalog
 * credentials never leave the full client. */
export async function publishCompanionSnapshot(snapshot: CompanionHomeSnapshot): Promise<void> {
  const status = await getSyncStatus()
  if (status.state !== 'ready' || !status.paired) throw new Error('Create or join a sync group before pairing a TV.')
  await write('companion', JSON.stringify(snapshot))
}

export async function latestCompanionSnapshot(): Promise<CompanionHomeSnapshot | null> {
  const records = await read('companion')
  return records
    .flatMap((record) => {
      try {
        const value: unknown = JSON.parse(record.payload)
        return isCompanionSnapshot(value) ? [value] : []
      } catch { return [] }
    })
    .sort((left, right) => right.generatedAt - left.generatedAt)[0] ?? null
}

export async function publishPresence(): Promise<void> {
  const status = await getSyncStatus()
  if (status.state !== 'ready' || !status.paired) return
  const name = get(syncDeviceName).trim() || fallbackDeviceName(status.endpointId)
  await write('presence', JSON.stringify({
    app: 'izumi',
    kind: 'presence',
    version: 1,
    deviceId: status.endpointId,
    deviceName: name,
    updatedAt: Date.now(),
  }))
}

export async function listSyncMembers(): Promise<SyncMember[]> {
  const status = await getSyncStatus()
  if (status.state !== 'ready' || !status.paired) return []
  const named: Array<{ deviceId: string; name: string }> = []
  try {
    for (const record of await read('presence')) {
      const name = presenceName(record.payload)
      if (name) named.push({ deviceId: record.deviceId, name })
    }
  } catch { /* document still empty */ }
  try {
    for (const record of await read('manual')) {
      const snapshot = parseManualSnapshot(record.payload)
      if (snapshot?.deviceName) named.push({ deviceId: record.deviceId, name: snapshot.deviceName })
    }
  } catch { /* optional */ }
  return collectSyncMembers(
    status.endpointId,
    get(syncDeviceName).trim() || fallbackDeviceName(status.endpointId),
    named,
  )
}

export async function pushWatchProgress(): Promise<boolean> {
  if (get(companionRestorePending) || get(activeProfileLocked) || get(profileSwitcherOpen)) return false
  await libraryStorageReady()
  await flushLibraryStorage()
  const status = await getSyncStatus();
  if (status.state !== "ready" || !status.paired) return false;
  // Connected trackers own anime-level episode counts. Iroh still owns exact
  // per-episode resume positions because trackers cannot represent them.
  if (get(activeProfileId) !== syncProfileId || get(companionRestorePending) || get(activeProfileLocked) || get(profileSwitcherOpen)) return false
  try {
    await write('profiles', JSON.stringify({ app: 'izumi', kind: 'household-profiles', version: 1, household: get(profileHousehold) }))
    profileSyncError.set('')
  } catch (cause) {
    if (get(profilesEnabled)) {
      profileSyncError.set('Profile sync needs a current Worker and updated Izumi clients. Update your Worker in Sync settings, then retry.')
      throw cause
    }
  }
  const payload = { ...exportWatchBundle({ includeHistory: !trackersOwnProgress() }), exportedAt: 0, profileId: syncProfileId }
  if (get(activeProfileId) !== syncProfileId || get(companionRestorePending) || get(activeProfileLocked) || get(profileSwitcherOpen)) return false
  const written = await write(watchCategory(syncProfileId) as SyncCategory, JSON.stringify(payload))
  rememberMerged(mergedKey(watchCategory(syncProfileId), !trackersOwnProgress()), status.endpointId, written)
  watchSyncError.set('')
  return true;
}

export async function pullWatchProgress(): Promise<number> {
  if (get(companionRestorePending) || get(activeProfileLocked) || get(profileSwitcherOpen)) return 0
  await libraryStorageReady()
  const status = await getSyncStatus();
  if (status.state !== "ready" || !status.paired) return 0;
  let imported = 0;
  try {
    for (const record of await read('profiles')) {
      if (get(companionRestorePending) || get(activeProfileLocked) || get(profileSwitcherOpen) || get(activeProfileId) !== syncProfileId) return imported
      try {
        const value = JSON.parse(record.payload)
        if (value?.app === 'izumi' && value.kind === 'household-profiles' && value.version === 1) mergeRemoteProfiles(value.household)
      } catch { /* ignore malformed peer data */ }
    }
    profileSyncError.set('')
  } catch (cause) {
    if (get(profilesEnabled)) {
      profileSyncError.set('Profile sync needs a current Worker and updated Izumi clients. Update your Worker in Sync settings, then retry.')
      throw cause
    }
  }
  if (get(activeProfileId) !== syncProfileId || get(companionRestorePending) || get(activeProfileLocked) || get(profileSwitcherOpen)) return 0
  const includeHistory = !trackersOwnProgress();
  const category = watchCategory(syncProfileId)
  const mergedAs = mergedKey(category, includeHistory)
  for (const record of await read(category as SyncCategory, Object.values(get(mergedWatchRecords)[mergedAs] ?? {}))) {
    if (get(activeProfileId) !== syncProfileId || get(companionRestorePending) || get(activeProfileLocked) || get(profileSwitcherOpen)) return imported
    try {
      if (!watchPayloadForProfile(record.payload, syncProfileId)) continue
      const merged = importJson(record.payload, { includeHistory });
      imported += merged.imported + merged.positionsImported + merged.originsImported
        + merged.episodeOriginsImported + merged.sceneBookmarksImported;
      rememberMerged(mergedAs, record.deviceId, record.hash)
    } catch {
      /* skip malformed peer record */
    }
  }
  return imported;
}

/** `includeAccounts` is only ever set by a first-run transfer the user confirmed on this device.
 *  Every other caller leaves it off, so routine snapshots stay credential-free. */
export async function sendManualSnapshot(includeAccounts = false): Promise<void> {
  const status = await getSyncStatus();
  if (status.state !== "ready" || !status.paired)
    throw new Error("This device is not paired.");
  await write(
    "manual",
    JSON.stringify(
      createManualSnapshot(
        status.endpointId,
        get(syncDeviceName) || pairingDeviceName(status.endpointId),
        includeAccounts,
      ),
    ),
  );
}

export async function listManualDevices(): Promise<ManualDevice[]> {
  const status = await getSyncStatus();
  if (status.state !== "ready" || !status.paired) return [];
  return (await read("manual"))
    .map((record) => {
      const snapshot = parseManualSnapshot(record.payload);
      return snapshot ? { ...snapshot, deviceId: record.deviceId } : null;
    })
    .filter((snapshot): snapshot is NonNullable<typeof snapshot> => !!snapshot)
    .map((snapshot) => ({
      ...snapshot,
      isThisDevice: snapshot.deviceId === status.endpointId,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function receiveManualSnapshot(snapshot: ManualDevice) {
  applyManualSnapshot(snapshot);
}

let initialized = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let timerDue = 0;
let writing = false;
// Playback saves its position every 5 s and every push rewrites the whole watch payload, so
// position ticks wait this long. Any other change still pushes after 1.5 s and carries them.
const POSITION_PUSH_MS = 60_000;

function scheduleWatchPush(delay = 1500) {
  const due = Date.now() + delay;
  // Never postpone a push that is already due sooner.
  if (timer !== undefined && timerDue <= due) return;
  clearTimeout(timer);
  timerDue = due;
  timer = setTimeout(async () => {
    timer = undefined;
    if (writing) return scheduleWatchPush(delay);
    writing = true;
    try {
      await pushWatchProgress();
    } catch (cause) {
      watchSyncError.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      writing = false;
    }
  }, delay);
}

/** Start automatic watch sync once for the app lifetime. */
export function initDeviceSync() {
  if (initialized) return;
  initialized = true;
  startCloudflareWorkerUpdateChecks()
  if (get(syncProvider) === 'cloudflare') void invoke<void>('sync_disable').catch(() => {})
  let primed = false;
  durableHistory.subscribe(() => {
    if (primed && !trackersOwnProgress()) scheduleWatchPush();
  });
  durablePositions.subscribe(() => {
    if (primed) scheduleWatchPush(POSITION_PUSH_MS);
  });
  sourceOrigins.subscribe(() => {
    if (primed) scheduleWatchPush();
  });
  episodeSourceOrigins.subscribe(() => {
    if (primed) scheduleWatchPush();
  });
  localLibrary.subscribe(() => {
    if (primed) scheduleWatchPush();
  });
  seriesTrackPreferences.subscribe(() => {
    if (primed) scheduleWatchPush();
  });
  discoveryQueueFeedback.subscribe(() => { if (primed) scheduleWatchPush() });
  sceneBookmarkRecords.subscribe(() => {
    if (primed) scheduleWatchPush();
  });
  anilistToken.subscribe(() => {
    if (primed) scheduleWatchPush();
  });
  malToken.subscribe(() => {
    if (primed) scheduleWatchPush();
  });
  profileHousehold.subscribe(() => {
    if (primed) scheduleWatchPush()
  })
  primed = true;

  const refresh = async () => {
    try {
      await pullWatchProgress();
      scheduleWatchPush();
    } catch (cause) {
      watchSyncError.set(cause instanceof Error ? cause.message : String(cause))
    }
  };
  listen("iroh-sync-ready", refresh).catch(() => {});
  listen("iroh-sync-update", () => {
    void pullWatchProgress();
  }).catch(() => {});
  // Cloudflare has no long-lived socket. A low-frequency pull keeps background edits from another
  // device converged without creating noisy traffic or putting pressure on free-plan quotas.
  setInterval(() => {
    if (get(syncProvider) === 'cloudflare') void refresh()
  }, 30_000)
  // Cover both startup orderings: the ready event may fire before this listener,
  // or native Iroh startup may take longer than one fixed delay.
  void (async () => {
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        const status = await getSyncStatus();
        if (status.state !== "starting") {
          await refresh();
          return;
        }
      } catch {
        /* native runtime is not ready yet */
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  })();
}
