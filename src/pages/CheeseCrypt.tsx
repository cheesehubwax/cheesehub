import { cryptStorage } from '@/lib/cryptStorage';
import { CryptStorageNotice } from '@/components/crypt/CryptStorageNotice';
import { CryptLinkShield } from '@/components/crypt/CryptLinkShield';
import { CryptConnectionNotice } from '@/components/crypt/CryptConnectionNotice';
import { useHiddenCryptGuidance } from '@/hooks/useCryptGuidance';
import { hideGuidance } from '@/lib/cryptGuidance';
import { explorerTx } from '@/lib/explorer';
// CHEESECrypt — encrypted on-chain messages paid in CHEESE.
// Intentionally not linked from the header or menus: reachable at /crypt only.
import { deliveryState } from '@/lib/cryptDelivery';
import { loadHistory, loadRoomStream, ROOM_STREAM_CACHE_MAX, saveHistory, saveRoomStream } from '@/lib/cryptHistoryCache';
import { fetchMessageDelta } from '@/lib/cheeseCrypt';
import { useCryptLib } from '@/hooks/useCryptLib';
import { loadVerified, setVerified, verifyState } from '@/lib/cryptSafety';
import { SafetyNumberDialog } from '@/components/crypt/SafetyNumberDialog';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Layout } from '@/components/Layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BlockedDialog } from '@/components/crypt/BlockedDialog';
import { PublicInboxDialog } from '@/components/crypt/PublicInbox';
import { decodeInboxRequests, declineRequest, inboxCandidates, loadPublicInbox, loadRequestDeclines, savePublicInbox } from '@/lib/cryptPublicInbox';
import { buildProfileNoteBatches, isProfileNote, latestProfiles, profileNoteCost, profileNoteParts, profileRecipients } from '@/lib/cryptProfileNotes';
import { ProfileShareDialog } from '@/components/crypt/ProfileShareDialog';
import { addBlocked, loadBlocked, removeBlocked, saveBlocked, withoutBlocked } from '@/lib/cryptBlocklist';
import { ChevronDown, ChevronUp, Eye, EyeOff, Loader2, Search, Upload, X } from 'lucide-react';
import { findMatches } from '@/lib/cryptSearch';
import { useWax } from '@/context/WaxContext';
import { useWaxTransaction } from '@/hooks/useWaxTransaction';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { encodeReply, parseReply, quoteOf, type ReplyRef } from '@/lib/cryptReply';
import { useCryptReplyNavigation } from '@/hooks/useCryptReplyNavigation';
import { useCryptReactionNavigation } from '@/hooks/useCryptReactionNavigation';
import { buildTipTransfer, encodeTip, isTipCommand, parseTipCommand, type Tip } from '@/lib/cryptTips';
import { amountUnits, buildRainTransfers, encodeRain, isRainCommand, makeRain, orderRainMessages, parseRainCommand, rainTotal, RAIN_TOKENS, type Rain } from '@/lib/cryptRain';
import { findRainRecipients } from '@/lib/cryptRainHistory';
import { cryptChainPost } from '@/lib/cryptChainRead';
import { cryptTokenBalance } from '@/lib/cryptChainRead';
import { activeReactions, encodeReaction, reactionOpen, isReaction, reactionPills, targetRef, type ReactionEmoji } from '@/lib/cryptReactions';
import { useCryptJoinAlerts } from '@/hooks/useCryptJoinAlerts';
import { useCryptFriendBackup } from '@/hooks/useCryptFriendBackup';
import { CryptFriendBackupDialog } from '@/components/crypt/CryptFriendBackupDialog';
import { AvatarEditor, WalletAvatarPicker } from '@/components/crypt/AvatarEditor';
import { CryptNftCard } from '@/components/crypt/CryptNftCard';
import { useQuery } from '@tanstack/react-query';
import { activeHides, cachedCurators, cachedHides, curatorSet, fetchRoomCurators, fetchRoomHides, filterCuratedListings, filterVisibleListings } from '@/lib/cryptRoomDenylist';
import { nftToken, parseNftMessage } from '@/lib/cryptNft';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FriendNameDialog } from '@/components/crypt/FriendNameDialog';
import { cryptDisplayName, loadCryptBios, loadCryptNames, saveCryptName } from '@/lib/cryptNames';
import { CryptProfileDialog } from '@/components/crypt/CryptProfileDialog';
import { deriveRoomProfiles, encodeSelfRoomProfile, isSelfRoomProfile, loadRoomProfiles, mergeRoomProfiles, roomProfileEntries, saveRoomProfiles } from '@/lib/cryptRoomProfiles';
import { accountAvatar, parseAvatar, type CryptAvatar } from '@/lib/cryptAvatar';
import { PixelAvatar } from '@/components/crypt/PixelAvatar';
import { VaultPrompt } from '@/components/crypt/VaultPrompt';
import { CreateGroupDialog } from '@/components/crypt/CreateGroupDialog';
import { PaidActionDialog } from '@/components/crypt/PaidActionDialog';
import { buildCg2Actions, JOIN_NOTE_MAX, encodeAdmission, encodeMemberAdd, encodeRoomProfiles, MAX_PUBLIC_ROOM_MEMBERS, collectInvites, countFriendRequests, friendRequestResendable, deriveInviteGroups, encodeGroupText, encodeInvite, encodeRoomKeyControl, encodeMeta, encodeNotice, inviteTextSize, invitesSignature, loadDecisions, MAX_INVITE_MEMBERS, loadFriendDecisions, loadInvites, newInviteGroupId, saveDecision, saveInvites, scopedKeys, eventFromMember, ownerLeaveNotices, type Cg2Event, type InviteGroup, type InviteGroupView } from '@/lib/cryptInviteGroups';
import { ShareKeyDialog } from '@/components/crypt/ShareKeyDialog';
import { useCryptInstant } from '@/hooks/useCryptInstant';
import { isInstantAuthFailure, isResourceShortage, isTransientNodeError, RESOURCE_SHORTAGE_MESSAGE, TRANSIENT_NODE_MESSAGE } from '@/lib/cryptInstant';
import { CryptInstantDialog } from '@/components/crypt/CryptInstantDialog';
import { CryptPrivacyDialog } from '@/components/crypt/CryptPrivacyDialog';
import { CryptNightcrawler } from '@/components/crypt/CryptNightcrawler';
import { CryptPrivacyGate } from '@/components/crypt/CryptPrivacyGate';
import { CryptAnchorTorButton } from '@/components/crypt/CryptAnchorTor';
import { CryptTorWalletStatus } from '@/components/crypt/CryptTorWalletStatus';
import { privacyGateSatisfied } from '@/lib/cryptNetworkPrivacy';
import { DeviceTransferSendDialog } from '@/components/crypt/DeviceTransferSendDialog';
import { DeviceTransferReceiveDialog } from '@/components/crypt/DeviceTransferReceiveDialog';
import { loadPrivacyMode, savePrivacyMode, type PrivacyMode } from '@/lib/cryptNetworkPrivacy';
import { fetchSponsorBudget, invalidateSponsorBudget, isSponsorRejection, sponsorCryptActions, sponsorRemaining, SPONSOR_PART_UNITS } from '@/lib/cryptSponsor';
import { baselineMarks, defaultMark, firstUnreadIndex, firstVisitMarks, loadReadMarks, mergeMarks, sameMarks, saveReadMarks, unreadCounts, unreadReplies, type ReadMarks } from '@/lib/cryptUnread';
import { readKeyFileJson } from '@/lib/cryptKeyFileText';
import { wipeUnlockedSecrets, isVerifiedKey, isAnchorSession, loadLockedEnvelope, openLockedKey, parseLockedKeyFile, saveLockedEnvelope, sealKey, signLock, withProfile, ANCHOR_REQUIRED, type LockedKeyFile } from '@/lib/cryptKeyLock';
import { buildGroupMessageActions, burnerThreadEntries, decodeConversations, groupMessageCost, groupMessageSize, isDirectMessage, loadGroups, loadHiddenGroups, mergeGroups, saveGroups, setGroupHidden, type CryptGroup } from '@/lib/cryptGroups';
import {
  DirHandle, FRIENDS_DIR, PRIVATE_DIR, VAULT_DIR, VaultFileExistsError, forgetVault, friendKeyName, isMissingFolderError, listPrivateKeyAccounts, pickVault, privateKeyName,
  findPrivateKey, readFriendKeys, readVaultMarks, recallVault, vaultStatus, writeVaultMarks, rememberVault, replaceWithLocked, vaultSupported, vaultWritable, writeFriendKey, writeOwnPublicKey,
} from '@/lib/cryptVault';
import type { PublicKeyFile } from '@/lib/cheeseCrypt';
import { ChainMemo, MessagingKey, MAX_MESSAGE_BYTES, MAX_HISTORY_PAGES, MAX_PARTS, messageCost, partCount, splitMessage, buildCreateKeyActions, buildPublishKeyActions, buildSendMessageActions, CRYPT_ROUTER_ENABLED, routeCryptActions, encryptMemo, fetchMessages, fetchContractStream, fetchStreamHistory, fetchRoomStream, mergeMemos, generateKey, loadContacts, loadContactAvatars, loadKey, loadRemovedContacts, removeContact, lookupPublishedKey, parseKeyFile, plaintextBytes, saveContact, saveKey, toPublicFile } from '@/lib/cheeseCrypt';
import { download } from '@/components/crypt/cryptDownload';
import { CryptSetupRecovery } from '@/components/crypt/CryptSetupRecovery';
import { CryptCreationPaymentDialog } from '@/components/crypt/CryptCreationPaymentDialog';
import { CryptSetupApprovalDialog } from '@/components/crypt/CryptSetupApprovalDialog';
import { defaultAnchorDevice } from '@/components/crypt/CryptAnchorInstructions';
import { useCryptSetupGuide } from '@/hooks/useCryptSetupGuide';
import { checkCreationPayment, clearPendingSetup, findRecentCreationPayment, loadPendingSetup, savePendingSetup } from '@/lib/cryptKeySetupRecovery';
import { ChatMessageItem } from '@/components/crypt/ChatMessageItem';
import { CryptPinnedMessages } from '@/components/crypt/CryptPinnedMessages';
import { latestPins, resolvePin, loadPinHistory, savePinHistory, mergePinHistory, type RoomPin } from '@/lib/cryptPins';
import { canPinMessage } from '@/lib/cryptModeration';
import { encodePin } from '@/lib/cryptInviteGroups';
import { CryptMessageBoundary } from '@/components/crypt/CryptMessageBoundary';
import { findCryptMessageNode } from '@/lib/cryptMessageDom';
import { EditedMessagesDialog } from '@/components/crypt/EditedMessagesDialog';
import { encodeAdmin, encodeFounder, encodeCollapse, encodeReport, encodeModeration, encodePolicySnapshot, encodeRoomPolicy, type MuteMinutes } from '@/lib/cryptInviteGroups';
import { applyCollapses, canCollapseAuthor, canMuteMember, collapsedKeys, collectReports, loadSeenReports, reportKey, saveSeenReports, deriveModeration, founderBadges, MAX_FOUNDERS, loadModerationMemos, mergeModerationMemos, moderateMessages, mutedUntil, restrictedAt, roomRole, saveModerationMemos } from '@/lib/cryptModeration';
import { applyEdits, canEdit, editTarget, encodeEdit, publicEditLog } from '@/lib/cryptEdits';
import type { ConversationEntry } from '@/lib/cryptGroups';
import { collectRoomKeys, collectRoomKeyOffs, collectRoomPadDefaults, currentRoomKeys, decodeRoomStream, latestRoomKeyEpoch, newRoomKeyBytes, ownedRoomKeys, ROOM_STREAM_TO, sealRoomPart, sealRoomText, type RoomKey } from '@/lib/cryptRoomKey';
import { adoptStealth, assertPaddedParts, chatPadding, setChatPad, FOOTPRINT_EVENT, isStealthChat, loadFootprint, padCount, paddedMessageSize, padMemos, resolveStealthRows, saveFootprint, setChatStealth, stealthFriends, type StealthCache, type StealthResolved } from '@/lib/cryptStealth';
import { encodeRoomKeyOff, encodeRoomPad, memberKey } from '@/lib/cryptInviteGroups';
import { buildShieldedCg2Actions, loadQuantumRooms, mergeQuantumRooms, saveQuantumRooms, shieldedRoomKeyEvents, type ShieldPair } from '@/lib/cryptRoomShield';
import { CryptRoomShieldBar, type RoomShieldView } from '@/components/crypt/CryptRoomShieldBar';
import type { MaskedKey } from '@/lib/cryptMaskedKey';
import { CryptHero } from '@/components/crypt/CryptHero';
import { CryptKeySetup } from '@/components/crypt/CryptKeySetup';
import { CryptLockGate } from '@/components/crypt/CryptLockGate';
import { CryptSidebar } from '@/components/crypt/CryptSidebar';
import { CryptAvatarRail } from '@/components/crypt/CryptAvatarRail';
import { isAccountStorageKey, recoveryCandidates, recoverFriends, recoverRoomRequests, recoveredRoomEvents, recoverOwnedRoomEvents, needsRoomRecovery } from '@/lib/cryptRestore';
import { readGroupBackup, writeGroupBackup } from '@/lib/cryptGroupBackup';
import { CryptChatHeader } from '@/components/crypt/CryptChatHeader';
import { canRequestRejoin, departedRoom, leftSinceRoomKey } from '@/lib/cryptRejoin';
import { CryptRoomRotateBar } from '@/components/crypt/CryptRoomRotateBar';
import { encodeReadmit } from '@/lib/cryptInviteGroups';
import { CryptComposer } from '@/components/crypt/CryptComposer';
import { DiscoverRoomsDialog, JoinRequests, RoomSettingsDialog } from '@/components/crypt/PublicRooms';
import { ReportRoomDialog } from '@/components/crypt/ReportRoomDialog';
import { buildReportAction, type ReportReason } from '@/lib/cryptRoomReports';
import { fetchRoomMemos, loadPreviousKeys, applyContactRotation, senderKey, encryptDirectMemo } from '@/lib/cheeseCrypt';
import { newPqcMaterial } from '@/lib/cryptPqcState';
import { useCryptQuantum } from '@/hooks/useCryptQuantum';
import { isPqcNotice } from '@/lib/cryptPqcHandshake';
import { useBurnerVersion, useCryptBurner } from '@/hooks/useCryptBurner';
import { burnerCandidates, isBurnerNotice, sealBurnerMemo } from '@/lib/cryptBurner';
import { burnerPeers } from '@/lib/cryptBurnerState';
import { loadBurnerStrangers, saveBurnerStrangers } from '@/lib/cryptBurnerSettings';
import { burnId, burnPeerOf, BurnerStartDialog, BurnerStrangersSetting, BurnerThreadBar, BurnerThreads } from '@/components/crypt/CryptBurner';
import { QuantumOfferNotice, QuantumUpgradeBanner, QuantumUpgradeDialog } from '@/components/crypt/CryptQuantumUpgrade';
import { isRotateNotice, loadRotation, markAnnounced, noticeMemos, pendingContactRotations, unannouncedFriends } from '@/lib/cryptKeyRing';
import { PROFILE_RECIPIENTS_PER_TX } from '@/lib/cryptProfileNotes';
import { useCryptKeyRotation } from '@/hooks/useCryptKeyRotation';
import { CryptKeyAgeBanner } from '@/components/crypt/CryptKeyAgeBanner';
import { CryptKeyRotationCard } from '@/components/crypt/CryptKeyRotationCard';
import { CryptRotateDialog } from '@/components/crypt/CryptRotateDialog';
import { forgetInstantKey } from '@/lib/cryptInstant';
import { clearCopiedChatText, setClipboardCleanupNotice } from '@/lib/cryptClipboard';
import { announceClipboardCleanup } from '@/components/crypt/CryptClipboardSetting';
import { useCryptDisplayCover, useCryptPrintHiding } from '@/hooks/useCryptDisplayCover';
import { loadHardening, loadIdleMinutes, loadShield, saveHardening, saveIdleMinutes, saveShield, type IdleMinutes, type LockHardening } from '@/lib/cryptPanicLock';
import { clearLockedEnvelope } from '@/lib/cryptKeyLock';
import { forgetVaultForAccount } from '@/lib/cryptVault';
import { useNavigate } from 'react-router-dom';
import { useCryptAutoLock } from '@/hooks/useCryptAutoLock';
import { CryptTrustContext } from '@/components/crypt/CryptTrustBadge';
import {
  JOIN_REQUEST_COST, LISTING_FEE_QUANTITY, ROOM_FEE_QUANTITY, buildJoinRequestActions, buildRoomActions, collectJoinRequests, collectListings, decodeRoomEvents, declineJoin, removeRoomRequest, roomRequestOutcomes, roomRequestNotes, encodeListing, encodeUnlist, listedRoomIds, loadJoinDeclines,
  loadLocalListings, loadRoomInfo, loadRoomRequests, ROOM_PREFIX, saveLocalListing, saveRoomInfo, saveRoomRequest, type JoinRequest, type RoomListing,
} from '@/lib/cryptRooms';

const ACCOUNT_RE = /^[a-z1-5.]{1,12}$/;
/** How often an open, visible messenger checks history for new messages. */
const LIVE_POLL_MS = 6000;
/** Full shared-stream read for accounts holding no room key; live checks cover the time in between. */
const NULL_STREAM_SWEEP_MS = 60_000;
const NO_STEALTH: StealthResolved = { rows: [], incoming: [], notices: [] };
const NO_KEYS: Record<string, string> = {};
/** Owner rule: everything sent in an ephemeral chat is paid by its sender's own wallet, never by the free budget. */
const BURNER_PAID = { paid: true } as const;

const CheeseCrypt = () => {
  const { accountName, isConnected, login, logout, session } = useWax();
  const [lockNonce, setLockNonce] = useState(0);
  const [gateOk, setGateOk] = useState(privacyGateSatisfied);
  const navigate = useNavigate();
  /** Panic lock: remounts the messenger, then always disconnects the wallet and stealth-redirects home. */
  const onLocked = useCallback(() => {
    setLockNonce(n => n + 1);
    void logout().catch(() => {});
    navigate('/', { replace: true });
  }, [logout, navigate]);
  /** Idle auto-lock: remounts the messenger onto its unlock prompt; the wallet stays connected and the page stays put. */
  const onIdleLocked = useCallback(() => setLockNonce(n => n + 1), []);
  useCryptPrintHiding();

  return (
    <Layout>
      <CryptLinkShield />
      <CryptHero />

      <div className="container pb-12 flex flex-col items-center max-w-5xl">
        <CryptStorageNotice />
        {!gateOk ? (
          <CryptPrivacyGate onDone={() => setGateOk(privacyGateSatisfied())} />
        ) : !isConnected || !accountName || !session ? (
          <div className="rounded-lg border border-cheese/20 bg-card/80 p-8 text-center space-y-4 max-w-md">
            <p className="text-muted-foreground">Connect your WAX wallet to read and send encrypted messages.</p>
            <CryptTorWalletStatus />
            <Button onClick={login} className="bg-cheese text-primary-foreground hover:bg-cheese/90">Connect wallet</Button>
            <div><CryptAnchorTorButton /></div>
            <p className="text-xs text-muted-foreground">Optional: send this page's Anchor wallet link through your own Tor helper. Set it up before connecting.</p>
          </div>
        ) : (
          <CryptMessageBoundary key={`${accountName}:${lockNonce}`}>
            <Messenger account={accountName} session={session} onLocked={onLocked} onIdleLocked={onIdleLocked} />
          </CryptMessageBoundary>
        )}
      </div>
    </Layout>
  );
};

/** Older than this, a WAX block is long past irreversibility (finality lags ~3 minutes). */
const DELIVERY_SETTLED_MS = 15 * 60 * 1000;
export function Messenger({ account, session, onLocked, onIdleLocked }: { account: string; session: NonNullable<ReturnType<typeof useWax>['session']>; onLocked?: () => void; onIdleLocked?: () => void }) {
  const { toast } = useToast();
  const [idleMinutes, setIdleMinutesState] = useState<IdleMinutes>(loadIdleMinutes);
  const setIdleMinutes = useCallback((m: IdleMinutes) => { saveIdleMinutes(m); setIdleMinutesState(m); }, []);
  const [shieldOn, setShieldOnState] = useState(loadShield);
  const setShieldOn = useCallback((on: boolean) => { saveShield(on); setShieldOnState(on); }, []);
  /** Panic lock: forget the unlocked key and this tab's instant key, then remount to discard all decrypted state. */
  const [hardening, setHardeningState] = useState<LockHardening>(loadHardening);
  const setHardening = useCallback((h: LockHardening) => { saveHardening(h); setHardeningState(h); }, []);
  const [locking, setLocking] = useState(false);
  useEffect(() => { setClipboardCleanupNotice(announceClipboardCleanup); }, []);
  /** Shared by both locks: the key handling is identical, only what happens afterwards (`done`) differs. */
  const lockKeys = useCallback((title: string, done?: () => void) => {
    const h = loadHardening();
    // Overwrites every unlocked secret at once; the page stops using the key in the same step.
    wipeUnlockedSecrets();
    // Best effort: the copied text is removed only if it is still on the clipboard and the browser allows the check.
    void clearCopiedChatText();
    setLocking(true);
    forgetInstantKey(account);
    toast({ title });
    if (!h.cold) { done?.(); return; }
    // Cold lock: drop this device's locked key copy and remembered folder before redrawing, so nothing re-finds it.
    clearLockedEnvelope(account);
    const forget = forgetVaultForAccount(account).catch(() => {});
    void Promise.race([forget, new Promise(r => setTimeout(r, 1500))]).then(() => done?.());
  }, [account, toast]);
  /** Panic lock (Lock now, Esc Esc, Ctrl/Cmd+Shift+L): the page then signs the wallet out and leaves for the home page. */
  const panicLock = useCallback(() => lockKeys('Signed out', onLocked), [lockKeys, onLocked]);
  /** Idle auto-lock: the same key wipe, but the wallet stays connected and the unlock prompt is shown here. */
  const idleLock = useCallback(() => lockKeys('CHEESECrypt locked after inactivity', onIdleLocked), [lockKeys, onIdleLocked]);
  const { executeTransaction: executeDirect } = useWaxTransaction(session);
  // Every CHEESECrypt transaction that fits the crypt.cheese router shape is sent through it; others stay direct.
  // Exact routed messages become a free crypt.cheese::sendfree while the live sponsor budget covers them;
  // join requests and everything in an ephemeral chat pass `paid` and always use the paid path.
  const [sponsorUnits, setSponsorUnits] = useState(0);
  const executeTransaction = useCallback(async (actions: unknown[], options?: Parameters<typeof executeDirect>[1], opts?: { paid?: boolean }) => {
    let out = CRYPT_ROUTER_ENABLED ? routeCryptActions(actions) : actions;
    let sponsored = false;
    if (CRYPT_ROUTER_ENABLED && !opts?.paid && out !== actions) {
      const free = sponsorCryptActions(out, sponsorRemaining(await fetchSponsorBudget()));
      sponsored = free !== out;
      out = free;
    }
    // Instant Messaging: a lone sendfree from this account is signed by the browser's messaging-only key.
    if (sponsored && instantRef.current.canSend(out)) {
      try {
        const txId = await instantRef.current.send(out);
        invalidateSponsorBudget();
        void fetchSponsorBudget(true).then(b => setSponsorUnits(sponsorRemaining(b)));
        return { success: true, txId };
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Instant send failed';
        if (isSponsorRejection(message)) {
          invalidateSponsorBudget();
          void fetchSponsorBudget(true).then(b => setSponsorUnits(sponsorRemaining(b)));
          const error = new Error("Today's free messaging budget is used up. Press Send again to send it as a normal paid message.");
          if (options?.showErrorToast !== false) toast({ title: 'Message not sent', description: error.message, variant: 'destructive' });
          return { success: false, txId: null, error };
        }
        // Only a rejected browser key (removed or replaced elsewhere) falls back to Anchor, so a send that
        // may already be on chain is never broadcast twice.
        if (isResourceShortage(message)) {
          const error = new Error(RESOURCE_SHORTAGE_MESSAGE);
          if (options?.showErrorToast !== false) toast({ title: 'Not enough CPU', description: error.message, variant: 'destructive' });
          return { success: false, txId: null, error };
        }
        if (!isInstantAuthFailure(message)) {
          const shown = isTransientNodeError(message) ? TRANSIENT_NODE_MESSAGE : message;
          if (options?.showErrorToast !== false) toast({ title: 'Message not sent', description: shown, variant: 'destructive' });
          return { success: false, txId: null, error: new Error(shown) };
        }
        void instantRef.current.refresh();
      }
    }
    const r = await executeDirect(out, options);
    if (!r.success && isResourceShortage(r.error?.message)) return { ...r, error: new Error(RESOURCE_SHORTAGE_MESSAGE) };
    if (!r.success && isTransientNodeError(r.error?.message)) return { ...r, error: new Error(TRANSIENT_NODE_MESSAGE) };
    if (sponsored) {
      invalidateSponsorBudget();
      void fetchSponsorBudget(true).then(b => setSponsorUnits(sponsorRemaining(b)));
      if (!r.success && isSponsorRejection(r.error?.message))
        return { ...r, error: new Error("Today's free messaging budget is used up. Press Send again to send it as a normal paid message.") };
    }
    return r;
  }, [executeDirect, toast]);
  const instant = useCryptInstant(account, session, executeDirect);
  const instantRef = useRef(instant);
  instantRef.current = instant;
  const [instantOpen, setInstantOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const hiddenGuidance = useHiddenCryptGuidance();
  const [moveOpen, setMoveOpen] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [privacyMode, setPrivacyModeState] = useState<PrivacyMode>(loadPrivacyMode);
  const setPrivacyMode = useCallback((m: PrivacyMode) => { savePrivacyMode(m); setPrivacyModeState(m); }, []);
  useEffect(() => {
    if (!CRYPT_ROUTER_ENABLED) return;
    let live = true;
    const read = () => void fetchSponsorBudget().then(b => { if (live) setSponsorUnits(sponsorRemaining(b)); });
    read();
    const t = setInterval(read, 60_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  const [sendDeclined, setSendDeclined] = useState<string | null>(null);
  const [pendingTip, setPendingTip] = useState<{ tip: Tip; balance: number | null } | null>(null);
  const [pendingRain, setPendingRain] = useState<{ rain: Rain; chat: string; draft: string; requested: number } | null>(null);
  const rainScope = useRef('');
  const permission = session.permissionLevel;
  const [candidateKey, setKey] = useState<MessagingKey | null>(() => loadKey(account));
  // Wallet-locked envelope of the current key (no secret inside); present once the key's backup is locked.
  const [lockedFile, setLockedFile] = useState<LockedKeyFile | null>(() => { const k = loadKey(account); return loadLockedEnvelope(account, k?.publicKey) ?? loadPendingSetup(account)?.file ?? null; });
  const keyLocked = !!lockedFile && !!candidateKey && lockedFile.account === account && lockedFile.publicKey === candidateKey.publicKey && isVerifiedKey(candidateKey);
  const canLock = isAnchorSession(session) && String(session.actor) === account;
  const key = keyLocked && canLock && !locking ? candidateKey : null;
  useCryptAutoLock(!!key, idleMinutes, panicLock, idleLock);
  useCryptDisplayCover(shieldOn && !!key);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const currentSession = useRef(session);
  currentSession.current = session;
  const signer = useCallback(async (publicKey: string) => {
    if (!alive.current || currentSession.current !== session || String(session.actor) !== account) throw new Error('Sign in with the owning Anchor account.');
    const signature = await signLock(session as unknown as Parameters<typeof signLock>[0], publicKey);
    if (!alive.current || currentSession.current !== session) throw new Error('The wallet changed. Please try again.');
    return signature;
  }, [session, account]);
  const setupGuide = useCryptSetupGuide(account, signer);
  const [anchorDevice, setAnchorDevice] = useState(defaultAnchorDevice);
  /** Opens a wallet-locked file with one free Anchor signature (never broadcast). */
  const unlockFile = useCallback(async (file: LockedKeyFile) => {
    if (!canLock) throw new Error(`This key is locked to ${file.account}. ${ANCHOR_REQUIRED}`);
    const opened = await openLockedKey(signer, file, account);
    if (!alive.current) throw new Error('The account changed. Open the key again for the current account.');
    saveKey(opened); setKey(opened); saveLockedEnvelope(file); setLockedFile(file);
    if (loadPendingSetup(account)?.file?.publicKey === file.publicKey) setBackupKey(file);
    clearPendingSetup(account);
    return opened;
  }, [canLock, signer, account]);
  const [contacts, setContacts] = useState<Record<string, string>>(() => loadContacts(account));
  // Friends' keys from before they rotated: they still open past chats but are never used to send.
  const [previousKeys, setPreviousKeys] = useState(() => loadPreviousKeys(account));
  const [rotation, setRotation] = useState(() => loadRotation(account));
  const [removedContacts, setRemovedContacts] = useState(() => loadRemovedContacts(account));
  const [avatars, setAvatars] = useState(() => loadContactAvatars(account));
  const [names, setNames] = useState(() => loadCryptNames(account));
  const [nicknames, setNicknames] = useState(() => loadCryptNames(account, 'nicknames'));
  // Display-only names/pictures of public-room members, from owners' admission directories.
  const [roomProfiles, setRoomProfiles] = useState(() => loadRoomProfiles(account));
  const [editingFriend, setEditingFriend] = useState<string | null>(null);
  const [bios, setBios] = useState(() => loadCryptBios(account));
  const [profileOf, setProfileOf] = useState<string | null>(null);
  const nameFor = (id: string) => id === account ? key?.displayName ?? account : cryptDisplayName(id, shownNames, nicknames);
  const [editingAvatar, setEditingAvatar] = useState(false);
  const [settingUpProfile, setSettingUpProfile] = useState(false);
  const [pendingProfile, setPendingProfile] = useState<{ avatar: CryptAvatar; displayName?: string; bio?: string } | null>(null);
  const [creationAgreed, setCreationAgreed] = useState(true);
  const creatingKey = useRef(false);
  const [showSharePrompt, setShowSharePrompt] = useState(false);
  const [showPublishPrompt, setShowPublishPrompt] = useState(false);
  const [publishAgreed, setPublishAgreed] = useState(true);
  const [active, setActive] = useState<string | null>(null);
  const [groups, setGroups] = useState(() => loadGroups(account));
  const [hiddenGroups, setHiddenGroups] = useState(() => loadHiddenGroups(account));
  const [blocked, setBlockedState] = useState(() => loadBlocked(account));
  const [showBlocked, setShowBlocked] = useState(false);
  const [publicInbox, setPublicInbox] = useState(() => loadPublicInbox(account));
  // Ephemeral chat proposals come from friends only unless this device also allows other accounts.
  const [burnerStrangers, setBurnerStrangers] = useState(() => loadBurnerStrangers(account));
  const [requestDeclines, setRequestDeclines] = useState(() => loadRequestDeclines(account));
  const acceptedRequestMessages = useRef(new Set<string>());
  const [sharingProfile, setSharingProfile] = useState(false);
  const [showHiddenGroups, setShowHiddenGroups] = useState(false);
  const [attachingNft, setAttachingNft] = useState(false);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [inviteStore, setInviteStore] = useState(() => loadInvites(account));
  const [decisions, setDecisions] = useState(() => loadDecisions(account));
  const [friendDeclines, setFriendDeclines] = useState(() => loadFriendDecisions(account));
  /** A paid group notice waiting for Terms + confirmation. */
  const [pendingNotice, setPendingNotice] = useState<null | { kind: 'joined' | 'leave' | 'friend' | 'friend-ok' | 'profile'; id: string; to?: string }>(null);
  const [editingInvite, setEditingInvite] = useState<null | { id: string; name: string; avatar?: CryptAvatar }>(null);
  const [paintingInvite, setPaintingInvite] = useState(false);
  const [newContact, setNewContact] = useState('');
  const [addingFriend, setAddingFriend] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState(true);
  const [friendsOpen, setFriendsOpen] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  // Public rooms: listings are public; my requests, local list actions and join declines stay on this device.
  const [roomsOpen, setRoomsOpen] = useState(false);
  const [askingRoom, setAskingRoom] = useState<RoomListing | null>(null);
  // Platform reports go to CHEESEHub admins (/admin), never the room's owner; one plain eosio.null notice, not a crypt.cheese fee.
  const [reportingRoom, setReportingRoom] = useState<RoomListing | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const reportRoom = useCallback(async (room: RoomListing, reason: ReportReason) => {
    setReportBusy(true);
    try {
      const r = await executeDirect([buildReportAction(account, [permission], { creator: room.creator, id: room.id }, reason)],
        { successTitle: 'Report sent to CHEESEHub', successDescription: 'The moderation team will review this room.', errorTitle: 'Report not sent' });
      if (r.success && r.txId) setReportingRoom(null);
    } finally { setReportBusy(false); }
  }, [executeDirect, account, permission]);
  const [acceptingJoin, setAcceptingJoin] = useState<JoinRequest | null>(null);
  const [decliningJoin, setDecliningJoin] = useState<JoinRequest | null>(null);
  // Optional short note typed into the ask / accept / decline dialog (only one is open at a time).
  const [joinNote, setJoinNote] = useState('');
  const [localListings, setLocalListings] = useState(() => loadLocalListings(account));
  const [roomRequests, setRoomRequests] = useState(() => loadRoomRequests(account));
  const [joinDeclines, setJoinDeclines] = useState(() => loadJoinDeclines(account));
  const [membersOpen, setMembersOpen] = useState(false);
  const [verifiedKeys, setVerifiedKeys] = useState<Record<string, string>>(() => loadVerified(account));
  useEffect(() => { setVerifiedKeys(loadVerified(account)); }, [account]);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [listHidden, setListHidden] = useState(() => { try { return cryptStorage.getItem(`cheesecrypt-sidebar-collapsed-${account}`) === '1'; } catch { return false; } });
  const toggleList = () => setListHidden(v => {
    try { cryptStorage.setItem(`cheesecrypt-sidebar-collapsed-${account}`, v ? '0' : '1'); } catch { /* storage unavailable */ }
    return !v;
  });
  const [memos, setMemos] = useState<ChainMemo[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [readMarks, setReadMarks] = useState<ReadMarks | null>(() => loadReadMarks(account));
  const [text, setText] = useState('');
  rainScope.current = `${account}|${active}|${text}|${key?.publicKey ?? 'locked'}`;
  const [editingMessage, setEditingMessage] = useState<ConversationEntry | null>(null);
  const [editLogRoom, setEditLogRoom] = useState<string | null>(null);
  const [pendingPin, setPendingPin] = useState<RoomPin | null>(null);
  const [pinFocus, setPinFocus] = useState<string | null>(null);
  useEffect(() => { setPendingPin(null); setPinFocus(null); }, [active]);
  useEffect(() => { if (!pinFocus) return; const timer = setTimeout(() => setPinFocus(null), 4000); return () => clearTimeout(timer); }, [pinFocus]);
  const [pendingModeration, setPendingModeration] = useState<{ id: string; member: string; action: 'mute' | 'ban' | 'admin' | 'unadmin' | 'founder' | 'collapse' | 'report'; minutes?: MuteMinutes; target?: string } | null>(null);
  const [seenReports, setSeenReports] = useState<string[]>(() => loadSeenReports(account));
  const [reportFocus, setReportFocus] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());
  /** In-chat keyword search: local only, over decrypted messages already on screen. */
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchIndex, setSearchIndex] = useState(0);
  const [savedControls, setSavedControls] = useState(() => loadModerationMemos(account));
  const [replyingTo, setReplyingTo] = useState<ReplyRef | null>(null);
  const [openQuote, setOpenQuote] = useState<ReplyRef | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  /** History pages to read; grows only when edits, invites or room logs need older rows. */
  const [depth, setDepth] = useState(1);
  /** Only messages newer than this page visit may autoplay sound effects; older history stays silent. */
  const openedAt = useRef(Date.now());
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setClock(Date.now()), 30_000); return () => clearInterval(id); }, []);
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLLIElement>(null);
  const [backupKey, setBackupKey] = useState<LockedKeyFile | null>(null);
  const [vault, setVault] = useState<DirHandle | null>(null);
  const friendBackupSaved = useCallback((name: string) => {
    toast({ title: `Saved ${name}'s key in cheesecrypt/friends` });
  }, [toast]);
  const friendBackup = useCryptFriendBackup(account, vault, setVault, friendBackupSaved);
  const queueFriendBackup = useCallback((name: string) => {
    const pub = loadContacts(account)[name];
    if (!pub) return;
    friendBackup.enqueue({ type: 'gpk-msg-pubkey', version: 1, account: name, publicKey: pub,
      ...(loadContactAvatars(account)[name] ? { avatar: loadContactAvatars(account)[name] } : {}),
      ...(loadCryptNames(account)[name] ? { displayName: loadCryptNames(account)[name] } : {}),
      ...(loadCryptBios(account)[name] ? { bio: loadCryptBios(account)[name] } : {}) });
  }, [account, friendBackup.enqueue]);
  useEffect(() => {
    const sync = () => {
      const update = <T,>(setter: (fn: (previous: T) => T) => void, next: T) =>
        setter(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
      const currentKey = loadKey(account);
      // A pending paid key lives only in this tab until sealing succeeds.
      if (!candidateKey || isVerifiedKey(candidateKey)) {
        if (currentKey) update(setKey, currentKey);
        update(setLockedFile, loadLockedEnvelope(account, currentKey?.publicKey) ?? loadPendingSetup(account)?.file ?? null);
      }
      update(setContacts, loadContacts(account)); update(setRemovedContacts, loadRemovedContacts(account));
      update(setPreviousKeys, loadPreviousKeys(account)); update(setRotation, loadRotation(account));
      update(setAvatars, loadContactAvatars(account)); update(setNames, loadCryptNames(account));
      update(setNicknames, loadCryptNames(account, 'nicknames')); update(setBios, loadCryptBios(account)); update(setRoomProfiles, loadRoomProfiles(account));
      update(setGroups, loadGroups(account)); update(setHiddenGroups, loadHiddenGroups(account));
      update(setInviteStore, loadInvites(account)); update(setDecisions, loadDecisions(account));
      update(setFriendDeclines, loadFriendDecisions(account)); update(setBlockedState, loadBlocked(account));
      update(setRoomRequests, loadRoomRequests(account)); update(setLocalListings, loadLocalListings(account));
      update(setJoinDeclines, loadJoinDeclines(account)); update(setPublicInbox, loadPublicInbox(account)); update(setBurnerStrangers, loadBurnerStrangers(account));
      update(setRequestDeclines, loadRequestDeclines(account)); update(setSeenReports, loadSeenReports(account));
      update(setSavedControls, loadModerationMemos(account)); update(setReadMarks, loadReadMarks(account));
    };
    const onStorage = (event: StorageEvent) => {
      try { if (event.storageArea === window.localStorage && isAccountStorageKey(event.key, account)) sync(); } catch { /* storage unavailable */ }
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', sync);
    return () => { window.removeEventListener('storage', onStorage); window.removeEventListener('focus', sync); };
  }, [account, candidateKey]);
  // A remembered folder that was deleted or moved is forgotten so nothing tries to save into it.
  useEffect(() => {
    let alive = true;
    setVault(null);
    (async () => {
      const saved = await recallVault(account).catch(() => null);
      if (!alive || !saved) return;
      const status = await vaultStatus(saved).catch(() => 'ready' as const);
      if (!alive) return;
      if (status === 'missing') { await forgetVault(saved).catch(() => {}); setVault(null); }
      else setVault(saved);
    })();
    return () => { alive = false; };
  }, [account]);
  /** Read markers saved in the vault folder: undefined while checking, null when none or no access. */
  const [folderMarks, setFolderMarks] = useState<ReadMarks | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    setFolderMarks(undefined);
    (async () => {
      const v = await recallVault(account).catch(() => null);
      const ok = !!v && await vaultWritable(v, false).catch(() => false);
      const marks = ok && v ? await readVaultMarks(v, account) : null;
      if (!cancelled) setFolderMarks(marks);
    })();
    return () => { cancelled = true; };
  }, [account]);
  // A key left in the vault folder is found by its contents (any file name) once folder access is already granted.
  const [searchingVault, setSearchingVault] = useState(false);
  const loadKeyFromVault = useCallback(async (root: DirHandle, ask: boolean) => {
    if (!(await vaultWritable(root, ask).catch(() => false))) return false;
    const found = await findPrivateKey(root, account).catch(() => null);
    if (!found) return false;
    if (found.version === 2) {
      // Never pop a wallet request on its own; a locked file opens only when you ask.
      if (!ask) return false;
      try { await unlockFile(found as LockedKeyFile); }
      catch (e) { toast({ title: 'Could not unlock your key', description: (e as Error).message, variant: 'destructive' }); return true; }
      toast({ title: 'Your messaging key was unlocked', description: `Found in your ${VAULT_DIR} folder.` });
      return true;
    }
    if (!alive.current) return false;
    setKey(found as MessagingKey); setLockedFile(null);
    toast({ title: 'Your messaging key was loaded', description: `Found in your ${VAULT_DIR} folder.` });
    return true;
  }, [account, toast, unlockFile]);
  useEffect(() => { if (vault && !candidateKey) void loadKeyFromVault(vault, false); }, [vault, candidateKey, loadKeyFromVault]);
  // Opens the remembered folder (re-granting access inside this click) or picks a new one, then loads
  // this account's key by file contents. A miss explains which accounts' keys were found instead.
  const openVaultFolder = async (pickNew: boolean) => {
    setSearchingVault(true);
    try {
      let root = pickNew ? null : vault;
      if (!root) {
        if (!vaultSupported()) { fileRef.current?.click(); return; }
        root = await pickVault(); setVault(root); rememberVault(account, root).catch(() => {});
      }
      if (await loadKeyFromVault(root, true)) return;
      const others = await listPrivateKeyAccounts(root).catch(() => []);
      toast({
        title: `No private key for ${account} in that folder`,
        description: others.length
          ? `It holds keys for: ${others.join(', ')}. Sign in as one of those accounts, or use "Load my private key".`
          : 'No key files were found there. Use "Load my private key" to pick the file yourself.',
        variant: 'destructive',
      });
    } catch (e) {
      if (isMissingFolderError(e) && vault) {
        await forgetVault(vault).catch(() => {}); setVault(null);
        toast({ title: `Your saved ${VAULT_DIR} folder was moved or deleted`, description: 'Choose where it is now, or load your key file.', variant: 'destructive' });
      } else if ((e as DOMException)?.name !== 'AbortError') toast({ title: 'Could not open that folder', variant: 'destructive' });
    } finally { setSearchingVault(false); }
  };
  // Friends folder is shared by every account on this device; nicknames and removals stay per account.
  useEffect(() => {
    if (!vault) return;
    let cancelled = false;
    (async () => {
      if (!(await vaultWritable(vault, false).catch(() => false))) return;
      const files = await readFriendKeys(vault).catch(() => []);
      if (cancelled || !files.length) return;
      const removed = loadRemovedContacts(account);
      let changed = false;
      for (const f of files) {
        if (f.account === account || removed.includes(f.account)) continue;
        saveContact(account, f.account, f.publicKey, f.avatar, f.displayName, f.bio); changed = true;
      }
      if (changed && !cancelled) { setContacts(loadContacts(account)); setAvatars(loadContactAvatars(account)); setNames(loadCryptNames(account)); setBios(loadCryptBios(account)); }
    })();
    return () => { cancelled = true; };
  }, [vault, account]);

  const [backupReady, setBackupReady] = useState<DirHandle | null>(null);
  const backupWrites = useRef(Promise.resolve());
  useEffect(() => {
    let cancelled = false;
    setBackupReady(null);
    if (!vault || !key) return;
    const root = vault;
    (async () => {
      if (!(await vaultWritable(root, false))) return;
      await backupWrites.current;
      const backup = await readGroupBackup(root, key);
      if (cancelled) return;
      if (backup) {
        const current = loadInvites(account);
        for (const [id, g] of Object.entries(backup.invites)) {
          const held = current[id];
          if (!held || (held.creator === g.creator && held.created === g.created && held.members.every(m => g.members.some(n => n.account === m.account && n.publicKey === m.publicKey)))) current[id] = g;
        }
        saveInvites(account, current); setInviteStore(current);
        const local = loadDecisions(account);
        for (const [id, d] of Object.entries(backup.decisions)) if (!local[id] || local[id].at < d.at) saveDecision(account, id, d.status, d.at);
        setDecisions(loadDecisions(account));
        for (const [id, r] of Object.entries(backup.requests)) if (!loadRoomRequests(account)[id]) saveRoomRequest(account, r, r.time);
        setRoomRequests(loadRoomRequests(account));
        const controls = mergeModerationMemos(loadModerationMemos(account), backup.controls);
        saveModerationMemos(account, controls); setSavedControls(controls);
      }
      setBackupReady(root);
    })().catch(() => { if (!cancelled) toast({ title: 'Could not read group backup', description: 'Your existing backup was not replaced.', variant: 'destructive' }); });
    return () => { cancelled = true; };
  }, [vault, key, account, toast]);
  useEffect(() => {
    if (!key || !vault || backupReady !== vault) return;
    let cancelled = false;
    const root = vault;
    const data = { invites: inviteStore, decisions, requests: roomRequests, controls: savedControls };
    const timer = window.setTimeout(() => {
      backupWrites.current = backupWrites.current.then(async () => {
        if (cancelled || !(await vaultWritable(root, false))) return;
        await writeGroupBackup(root, key, data);
      }).catch(() => { if (!cancelled) toast({ title: 'Group backup not saved', description: 'Check folder access and available disk space.', variant: 'destructive' }); });
    }, 500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [vault, key, backupReady, account, inviteStore, decisions, roomRequests, savedControls, toast]);

  // Chain-footprint choices (stealth delivery per private chat, size padding): device-local.
  const [footprint, setFootprint] = useState(loadFootprint);
  useEffect(() => {
    const f = () => setFootprint(loadFootprint());
    window.addEventListener(FOOTPRINT_EVENT, f); window.addEventListener('storage', f);
    return () => { window.removeEventListener(FOOTPRINT_EVENT, f); window.removeEventListener('storage', f); };
  }, []);
  // eosio.null copies seen in the pages the live check already reads (public ciphertext, not tied to an account).
  const [liveNulls, setLiveNulls] = useState<ChainMemo[]>([]);
  const noteNulls = useCallback((rows: ChainMemo[] | undefined) => {
    if (!rows?.length) return;
    setLiveNulls(prev => { const next = mergeMemos(prev, rows); return next === prev ? prev : next.slice(0, ROOM_STREAM_CACHE_MAX); });
  }, []);
  const inFlight = useRef(false);
  const historyScope = `${account}:${privacyMode}:${key?.publicKey ?? ''}`;
  const currentHistoryScope = useRef(historyScope);
  currentHistoryScope.current = historyScope;
  const hydratedScope = useRef('');
  const cacheAllowed = useRef(true);
  const catchupPending = useRef(false);
  const loadedDepth = useRef(0);
  const [checkpoint, setCheckpoint] = useState(0);
  // Only replace the list when something changed, so a quiet poll never re-renders the chat.
  const applyMemos = useCallback((next: Awaited<ReturnType<typeof fetchMessages>>) => {
    setMemos(prev => {
      const sig = (l: typeof next) => l.map(m => `${m.txId}:${m.memo}`).join('|');
      return prev.length === next.length && sig(prev) === sig(next) ? prev : next;
    });
  }, []);
  // Live checks read the shared crypt.cheese stream from this cursor; full account reads only on load
  // (Standard), when the stream overflows its page cap, or on an explicit request.
  const streamCursor = useRef(0);
  const fullRead = useCallback(async (maximum: boolean) => {
    const scope = currentHistoryScope.current;
    const started = Date.now();
    const rows = maximum ? await fetchStreamHistory(account, depth) : await fetchMessages(account, depth, true, depth === 1 ? 100 : 500);
    if (!alive.current || currentHistoryScope.current !== scope) return;
    setMemos(prev => mergeMemos(prev, rows));
    loadedDepth.current = Math.max(loadedDepth.current, depth);
    streamCursor.current = Math.max(streamCursor.current, started);
    setCheckpoint(streamCursor.current);
    setLoaded(true);
  }, [account, depth]);
  useEffect(() => {
    if (key && checkpoint > 0 && hydratedScope.current === historyScope && cacheAllowed.current) void saveHistory(account, privacyMode, memos, checkpoint, Math.max(1, loadedDepth.current));
  }, [account, privacyMode, key, memos, checkpoint]);
  const refresh = useCallback(async () => {
    if (!key || inFlight.current) return;
    const scope = currentHistoryScope.current;
    setLoading(true);
    inFlight.current = true;
    try {
      if (hydratedScope.current !== scope) {
        const cached = await loadHistory(account, privacyMode);
        if (!alive.current || currentHistoryScope.current !== scope) return;
        hydratedScope.current = scope;
        cacheAllowed.current = true;
        catchupPending.current = !!cached;
        if (cached) {
          applyMemos(cached.rows);
          loadedDepth.current = cached.depth;
          streamCursor.current = cached.cursor; setCheckpoint(0);
          setLoaded(true);
        } else {
          applyMemos([]); loadedDepth.current = 0; streamCursor.current = 0; setCheckpoint(0);
        }
      }
      if (!streamCursor.current || depth > loadedDepth.current) await fullRead(privacyMode === 'maximum');
      else {
        const result = privacyMode === 'maximum'
          ? await fetchContractStream(account, streamCursor.current)
          : await fetchMessageDelta(account, streamCursor.current);
        if (!alive.current || currentHistoryScope.current !== scope) return;
        setMemos(prev => mergeMemos(prev, result.rows));
        noteNulls(result.nulls);
        if (result.complete) { catchupPending.current = false; streamCursor.current = result.cursor; setCheckpoint(result.cursor); }
        else throw new Error('History catch-up is incomplete; its saved checkpoint was retained.');
      }
    }
    catch { toast({ title: 'Could not load messages', description: 'History servers did not answer. Try again shortly.', variant: 'destructive' }); }
    finally { if (alive.current && currentHistoryScope.current === scope) setLoading(false); inFlight.current = false; }
  }, [key, account, depth, toast, fullRead, privacyMode, applyMemos, noteNulls]);
  const loadFullHistory = useCallback(async () => {
    if (!key || inFlight.current) return;
    const scope = currentHistoryScope.current;
    inFlight.current = true;
    try {
      const started = Date.now();
      const rows = await fetchMessages(account, MAX_HISTORY_PAGES, true);
      if (!alive.current || currentHistoryScope.current !== scope) return;
      setMemos(prev => mergeMemos(prev, rows)); loadedDepth.current = MAX_HISTORY_PAGES;
      // Explicit account-history consent in Maximum must not change its stream-only cache.
      if (privacyMode === 'maximum') cacheAllowed.current = false;
      if (privacyMode === 'standard') { streamCursor.current = started; setCheckpoint(started); }
    }
    catch { toast({ title: 'Could not load history', description: 'History servers did not answer. Try again shortly.', variant: 'destructive' }); }
    finally { inFlight.current = false; }
  }, [account, key, privacyMode, toast]);
  // Background check: no spinner, no error toast — a missed poll is retried on the next tick.
  const poll = useCallback(async () => {
    if (inFlight.current || !key) return;
    if (catchupPending.current || !streamCursor.current || depth > loadedDepth.current) { await refresh(); return; }
    const scope = currentHistoryScope.current;
    inFlight.current = true;
    try {
      const r = await fetchContractStream(account, streamCursor.current);
      if (!alive.current || currentHistoryScope.current !== scope) return;
      setMemos(prev => mergeMemos(prev, r.rows));
      noteNulls(r.nulls);
      if (r.complete) { streamCursor.current = r.cursor; setCheckpoint(r.cursor); }
      else catchupPending.current = true;
      // Never skip an offline gap by replacing its cursor with a bounded recent-window read.
      // The explicit refresh catches up Standard history; Maximum retains its safe cursor.
    } catch { /* retry next tick */ }
    finally { inFlight.current = false; }
  }, [account, key, depth, refresh, fullRead, privacyMode, noteNulls]);

  useEffect(() => { if (key) refresh(); }, [key, refresh]);
  useEffect(() => {
    if (!key) return;
    const tick = () => { if (document.visibilityState === 'visible') poll(); };
    const id = window.setInterval(tick, LIVE_POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') poll(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); };
  }, [key, poll]);

  // Blocked accounts are dropped before any decryption, so their DMs and group copies never surface.
  const [pinHistory, setPinHistory] = useState(() => loadPinHistory(account, privacyMode));
  useEffect(() => { setPinHistory(loadPinHistory(account, privacyMode)); }, [account, privacyMode]);
  const visibleAll = useMemo(() => withoutBlocked(mergeModerationMemos(privacyMode === 'maximum' ? savedControls : mergeModerationMemos(savedControls, pinHistory), memos), account, blocked), [memos, savedControls, pinHistory, privacyMode, account, blocked]);
  // Copies addressed to eosio.null (shared-key rooms, stealth private chats) come from the account-blind
  // crypt.cheese stream every user reads. The full read repeats on every check only while I hold a room key;
  // otherwise it is an occasional sweep, and the live check's own pages supply new copies in between.
  // Maximum privacy keeps nothing on disk; otherwise the last-good ciphertext shows instantly after reload.
  const persistRoomStream = privacyMode !== 'maximum';
  const [holdsRoomKey, setHoldsRoomKey] = useState(false);
  const hasFriends = useMemo(() => Object.keys(contacts).some(c => c !== account), [contacts, account]);
  // Ephemeral chats (cryptBurner.ts) always travel as eosio.null copies, also with accounts that are not friends.
  const burnerVersion = useBurnerVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const holdsBurner = useMemo(() => burnerPeers(account).length > 0, [account, burnerVersion]);
  const { data: roomStreamCache } = useQuery({
    queryKey: ['crypt-room-stream-cache', privacyMode], enabled: !!key && persistRoomStream,
    queryFn: () => loadRoomStream(privacyMode), staleTime: Infinity,
  });
  const { data: roomStream } = useQuery({
    queryKey: ['crypt-room-stream', account], enabled: !!key && (holdsRoomKey || hasFriends || holdsBurner), queryFn: () => fetchRoomStream(),
    staleTime: 10_000, refetchInterval: () => (document.visibilityState === 'visible' ? (holdsRoomKey ? LIVE_POLL_MS : NULL_STREAM_SWEEP_MS) : false),
    // Reads are idempotent; back off across slow history nodes instead of waiting for the next poll.
    retry: 4, retryDelay: attempt => Math.min(1500 * 2 ** attempt, 15_000),
  });
  const nullStream = useMemo(() => mergeMemos(mergeMemos(persistRoomStream ? roomStreamCache ?? [] : [], roomStream ?? []), liveNulls),
    [persistRoomStream, roomStreamCache, roomStream, liveNulls]);
  useEffect(() => {
    if (!persistRoomStream || (!roomStream?.length && !liveNulls.length)) return;
    void saveRoomStream(privacyMode, nullStream);
  }, [persistRoomStream, privacyMode, roomStream, liveNulls, nullStream]);
  // Stealth private chats (cryptStealth.ts): my own eosio.null copies and friends' copies that open with a
  // friend's key become ordinary direct rows here, so every later step treats them like any private message.
  // Handshake notices of ephemeral chats with friends are picked out here too: they never become chat rows.
  const stealthCache = useMemo<StealthCache>(() => new Map(), [key, contacts, previousKeys]);
  const stealthSeen = useRef<StealthResolved>(NO_STEALTH);
  const nullRows = useMemo(() => mergeMemos(visibleAll.filter(m => m.to === ROOM_STREAM_TO), nullStream.filter(m => !blocked.includes(m.from))), [visibleAll, nullStream, blocked]);
  const stealth = useMemo(() => {
    if (!key || !hasFriends) return NO_STEALTH;
    const found = resolveStealthRows(nullRows, key, contacts, previousKeys, stealthCache);
    const next: StealthResolved = { rows: withoutBlocked(found.rows, account, blocked), incoming: found.incoming.filter(f => !blocked.includes(f)), notices: withoutBlocked(found.notices, account, blocked) };
    // Keep the previous object while nothing changed, so a quiet stream read never re-decodes every chat.
    const sig = (r: StealthResolved) => `${r.rows.map(m => `${m.txId}:${m.to}:${m.memo.slice(7, 39)}`).join('|')}#${r.incoming.join(',')}#${r.notices.map(n => `${n.txId}:${n.from}:${n.text}`).join('|')}`;
    if (sig(next) === sig(stealthSeen.current)) return stealthSeen.current;
    stealthSeen.current = next;
    return next;
  }, [key, hasFriends, nullRows, blocked, contacts, previousKeys, stealthCache, account]);
  // Shared-key room copies also go to eosio.null; they are decoded only with room keys (cryptRoomKey.ts), never as a DM.
  const visibleMemos = useMemo(() => {
    const direct = visibleAll.some(m => m.to === ROOM_STREAM_TO) ? visibleAll.filter(m => m.to !== ROOM_STREAM_TO) : visibleAll;
    return stealth.rows.length ? mergeMemos(direct, stealth.rows) : direct;
  }, [visibleAll, stealth]);
  // A friend's stealth copy is found only in the shared stream, which reaches back a limited distance, so it
  // joins this account's saved ciphertext history once seen (as the direct row it stands for).
  useEffect(() => {
    if (!loaded) return;
    const incoming = stealth.rows.filter(r => r.to === account);
    if (incoming.length) setMemos(prev => mergeMemos(prev, incoming));
  }, [stealth, account, loaded]);
  // Reply the way a friend writes: their stealth copy switches this chat to stealth unless I already chose.
  useEffect(() => {
    if (!stealth.incoming.length) return;
    const held = loadFootprint();
    const next = adoptStealth(held, account, stealth.incoming);
    if (next !== held) setFootprint(saveFootprint(next));
  }, [stealth, account]);

  const restoreCandidates = useMemo(() => recoveryCandidates(visibleMemos, account,
    new Set([...Object.keys(contacts), ...blocked, ...removedContacts])), [visibleMemos, account, contacts, blocked, removedContacts]);
  const { data: restoreKeys } = useQuery({
    queryKey: ['crypt-restore-keys', account, key?.publicKey, restoreCandidates],
    enabled: !!key && restoreCandidates.length > 0,
    queryFn: async () => {
      const found: Record<string, string> = {};
      for (const name of restoreCandidates) {
        try { const pub = await lookupPublishedKey(name); if (pub) found[name] = pub; } catch { /* retry on focus */ }
      }
      return found;
    }, staleTime: 60_000, retry: false,
  });
  useEffect(() => {
    if (!key || !restoreKeys) return;
    let changed = false;
    for (const [name, pub] of Object.entries(recoverFriends(visibleMemos, key, restoreKeys))) {
      if (loadContacts(account)[name] || loadBlocked(account).includes(name) || loadRemovedContacts(account).includes(name)) continue;
      saveContact(account, name, pub); changed = true;
    }
    if (changed) setContacts(loadContacts(account));
  }, [key, restoreKeys, visibleMemos, account]);

  const lastAt = useMemo(() => {
    const out: Record<string, number> = {};
    visibleMemos.forEach((m) => { const p = m.from === account ? m.to : m.from; out[p] = Math.max(out[p] ?? 0, m.time); });
    return out;
  }, [visibleMemos, account]);

  // Keys introduced by invite groups decrypt only that group's traffic (never DMs, never the Friends list).
  const scoped = useMemo(() => scopedKeys(inviteStore, account), [inviteStore, account]);
  const decodedAll = useMemo(() => key ? decodeConversations(visibleMemos, key, contacts, clock, scoped, previousKeys) : [], [visibleMemos, key, contacts, clock, scoped, previousKeys]);
  // Ephemeral chats (hooks/useCryptBurner): temporary threads kept apart from every ordinary chat. A proposal
  // from an account that is not a friend is read only when this device allows it, with that account's published key.
  const burnerLookups = useMemo(() => burnerStrangers ? burnerCandidates(visibleAll, account, new Set([...Object.keys(contacts), ...blocked]), clock) : [],
    [burnerStrangers, visibleAll, account, contacts, blocked, clock]);
  const { data: burnerKeys = NO_KEYS } = useQuery({
    queryKey: ['crypt-burner-keys', account, burnerLookups],
    enabled: burnerStrangers && !!key && burnerLookups.length > 0,
    queryFn: async () => {
      const found: Record<string, string> = {};
      // Sequential and bounded; an unchanged candidate list never triggers a new lookup.
      for (const from of burnerLookups) {
        try { const pub = await lookupPublishedKey(from); if (pub) found[from] = pub; } catch { /* next foreground retry */ }
      }
      return found;
    },
    staleTime: 60_000, retry: false, placeholderData: prev => prev,
  });
  const burnerRows = useMemo(() => [...visibleAll.filter(m => m.to !== ROOM_STREAM_TO), ...nullRows], [visibleAll, nullRows]);
  const burner = useCryptBurner({ account, key, contacts, now: clock, entries: decodedAll, stealthNotices: stealth.notices, rows: burnerRows, strangerKeys: burnerStrangers ? burnerKeys : NO_KEYS });
  const burnerEntries = useMemo(() => burnerThreadEntries(burner.parts), [burner.parts]);
  // Everything below never sees a handshake notice as a chat message.
  const decoded = useMemo(() => decodedAll.some(e => !e.igroup && !e.group && isBurnerNotice(e.text)) ? decodedAll.filter(e => e.igroup || e.group || !isBurnerNotice(e.text)) : decodedAll, [decodedAll]);
  const cg2Events = useMemo<Cg2Event[]>(() => decoded.flatMap(c => c.control && c.usedKey
    ? [{ key: c.key, txId: c.txId, time: c.time, from: c.from, to: c.to, control: c.control, usedKey: c.usedKey }] : []), [decoded]);
  // Creators of public rooms I asked to join: their listing key reads only their invite to that room.
  const { data: roomMemos, isFetching: roomsLoading, refetch: refetchRooms } = useQuery({
    queryKey: ['crypt-rooms'], enabled: !!key && loaded, queryFn: () => fetchRoomMemos(ROOM_PREFIX),
    staleTime: 30 * 60_000, refetchInterval: () => (roomsOpen && document.visibilityState === 'visible' ? 60_000 : false), retry: false,
  });
  const listings = useMemo(() => collectListings(roomMemos ?? []).filter(l => !blocked.includes(l.creator)), [roomMemos, blocked]);
  // CHEESEHub admins hide rooms on chain from /admin; display-only, the last good read is kept during outages.
  const { data: hideRecords } = useQuery({ queryKey: ['crypt-room-hides'], enabled: !!key && roomsOpen, queryFn: fetchRoomHides, staleTime: 5 * 60_000, retry: false });
  const roomHides = useMemo(() => hideRecords ? activeHides(hideRecords) : cachedHides(), [hideRecords]);
  // Curated directory: only CHEESEHub admins can list public rooms; everyone else keeps private rooms.
  const { data: curatorList } = useQuery({ queryKey: ['crypt-room-curators'], enabled: !!key && loaded, queryFn: fetchRoomCurators, staleTime: 5 * 60_000, retry: false });
  const curators = useMemo(() => curatorSet(curatorList ?? cachedCurators()), [curatorList]);
  const canListRooms = curators.has(account);
  const directoryListings = useMemo(() => filterVisibleListings(filterCuratedListings(listings, curators), roomHides), [listings, curators, roomHides]);
  // Name precedence (display only): friends' own profiles, then room directories, then a listing's creator name.
  const shownNames = useMemo(() => {
    const out: Record<string, string> = {};
    for (const l of listings) if (l.creatorName && !out[l.creator]) out[l.creator] = l.creatorName;
    for (const [a, p] of Object.entries(roomProfiles)) if (p?.displayName) out[a] = p.displayName;
    return { ...out, ...names };
  }, [listings, roomProfiles, names]);
  const shownAvatars = useMemo(() => {
    const out: typeof avatars = {};
    for (const [a, p] of Object.entries(roomProfiles)) if (p?.avatar) out[a] = p.avatar;
    return { ...out, ...avatars };
  }, [roomProfiles, avatars]);
  const restoredRequests = useMemo(() => key ? recoverRoomRequests(visibleMemos, key, listings, roomRequests) : roomRequests,
    [visibleMemos, key, listings, roomRequests]);
  useEffect(() => {
    if (restoredRequests === roomRequests) return;
    let changed = false;
    for (const [id, request] of Object.entries(restoredRequests)) {
      if (loadRoomRequests(account)[id]) continue;
      saveRoomRequest(account, request, request.time); changed = true;
    }
    if (changed) setRoomRequests(loadRoomRequests(account));
  }, [restoredRequests, roomRequests, account]);
  const roomInviteEvents = useMemo(() => key ? recoveredRoomEvents(visibleMemos, key, restoredRequests) : [],
    [visibleMemos, key, restoredRequests]);
  const ownedRoomEvents = useMemo(() => key ? recoverOwnedRoomEvents(visibleMemos, key, listings, inviteStore, contacts) : [], [visibleMemos, key, listings, inviteStore, contacts]);
  const allGroupEvents = useMemo(() => [...new Map([...cg2Events, ...roomInviteEvents, ...ownedRoomEvents].map(e => [e.key, e])).values()], [cg2Events, roomInviteEvents, ownedRoomEvents]);
  const invites = useMemo(() => key ? collectInvites(allGroupEvents, account, [key.publicKey, ...(key.retired ?? []).map(r => r.publicKey)], contacts, inviteStore, restoredRequests) : inviteStore,
    [allGroupEvents, account, key, contacts, inviteStore, restoredRequests]);
  // Copies of a room key that opened only under a Quantum Shield session key (never the classical box).
  const shieldedKeyEvents = useMemo(() => key ? shieldedRoomKeyEvents(allGroupEvents, visibleMemos, key) : new Set<string>(), [allGroupEvents, visibleMemos, key]);
  const roomKeyList = useMemo(() => [...collectRoomKeys(allGroupEvents, invites, account, shieldedKeyEvents), ...ownedRoomKeys(allGroupEvents, invites, account, shieldedKeyEvents)], [allGroupEvents, invites, account, shieldedKeyEvents]);
  // Rooms whose owner requires Quantum Shield, remembered from the owner's own listing (newest wins) so a failed
  // listing read never drops a room back to ordinary sending.
  const [quantumRooms, setQuantumRooms] = useState(() => loadQuantumRooms(account));
  useEffect(() => {
    const held = loadQuantumRooms(account);
    const next = mergeQuantumRooms(held, listings.filter(l => invites[l.id]?.creator === l.creator).map(l => ({ id: l.id, on: !!l.quantum, at: l.time })));
    if (next !== held) saveQuantumRooms(account, next);
    setQuantumRooms(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
  }, [listings, invites, account]);
  const roomKeyOffs = useMemo(() => collectRoomKeyOffs(allGroupEvents, invites, account), [allGroupEvents, invites, account]);
  const roomKeysNow = useMemo(() => currentRoomKeys(roomKeyList, roomKeyOffs), [roomKeyList, roomKeyOffs]);
  // Owners' size-padding defaults for shared-key rooms (authenticated owner notices; my own choice per room overrides).
  const roomPadDefaults = useMemo(() => collectRoomPadDefaults(allGroupEvents, invites, account), [allGroupEvents, invites, account]);
  // The shared-stream reads above run on every live check only while I hold a room key.
  useEffect(() => { setHoldsRoomKey(roomKeyList.length > 0); }, [roomKeyList]);
  const roomEntries = useMemo(() => {
    if (!roomKeyList.length) return [];
    const own = visibleAll.filter(m => m.to === ROOM_STREAM_TO);
    const rows = mergeMemos(own, nullStream.filter(m => !blocked.includes(m.from)));
    return decodeRoomStream(rows, roomKeyList, invites, account);
  }, [roomKeyList, visibleAll, nullStream, blocked, invites, account]);
  useEffect(() => {
    // Owners and members can both have admissions outside the fast first page.
    // Finish each read before increasing depth; failures must not skip recovery pages.
    if (!key || !loaded || loading || inFlight.current || loadedDepth.current < depth || depth >= MAX_HISTORY_PAGES) return;
    if (needsRoomRecovery(key, listings, invites, restoredRequests)) setDepth(d => Math.min(MAX_HISTORY_PAGES, d + 1));
  }, [key, listings, invites, restoredRequests, loaded, loading, depth, checkpoint]);
  useEffect(() => {
    // Compares member keys too, so a creator adding members to a known group is saved.
    if (invitesSignature(invites) === invitesSignature(inviteStore)) return;
    saveInvites(account, invites); setInviteStore(invites);
  }, [invites, inviteStore, account]);
  const { moderation, roomPins } = useMemo(() => {
    const roomPins: Record<string, RoomPin[]> = {};
    return { moderation: deriveModeration(allGroupEvents, invites, account, roomPins), roomPins };
  }, [allGroupEvents, invites, account]);
  useEffect(() => {
    // Self-descriptions from members muted or banned at send time are dropped like their other traffic.
    const usable = allGroupEvents.filter(e => !isSelfRoomProfile(e, invites, account) || (e.control.kind === 'profiles' && !restrictedAt(moderation[e.control.id], e.from, e.time)));
    const next = mergeRoomProfiles(roomProfiles, deriveRoomProfiles(usable, invites, account));
    if (JSON.stringify(next) === JSON.stringify(roomProfiles)) return;
    saveRoomProfiles(account, next); setRoomProfiles(next);
  }, [allGroupEvents, invites, account, roomProfiles, moderation]);
  useEffect(() => {
    const controlTxs = new Set(allGroupEvents.filter(e => (e.control.kind === 'invite' || e.control.kind === 'admission') || e.control.kind === 'add' || e.control.kind === 'readmit' || e.control.kind === 'leave' || e.control.kind === 'joined' || e.control.kind === 'room' || e.control.kind === 'mute' || e.control.kind === 'ban' || e.control.kind === 'policy' || e.control.kind === 'admin' || e.control.kind === 'founder' || e.control.kind === 'collapse' || e.control.kind === 'report' || e.control.kind === 'roomkey' || e.control.kind === 'roomkey-off' || e.control.kind === 'roompad' || e.control.kind === 'pin').filter(e => {
      if ((e.control.kind === 'invite' || e.control.kind === 'admission')) return invites[e.control.invite.id]?.creator === e.from;
      if (e.control.kind === 'roomkey' || e.control.kind === 'roomkey-off' || e.control.kind === 'roompad') return invites[e.control.id]?.creator === e.from && !!eventFromMember(e, invites, account);
      return !!eventFromMember(e, invites, account);
    }).map(e => e.txId));
    const next = mergeModerationMemos(savedControls, memos.filter(m => controlTxs.has(m.txId)));
    if (next.length === savedControls.length) return;
    saveModerationMemos(account, next); setSavedControls(next);
  }, [allGroupEvents, invites, account, memos, savedControls]);
  const inviteViews = useMemo(() => deriveInviteGroups(allGroupEvents.filter(e => e.control.kind !== 'msg' || !restrictedAt(moderation[e.control.id], e.from, e.time)), invites, account, decisions).map(v => {
    const banned = moderation[v.invite.id]?.bans ?? {};
    // Display-only fallback: a public room's picture from the owner's own listing when no group picture reached me.
    const listed = v.avatar ? undefined : listings.find(l => l.id === v.invite.id && l.creator === v.invite.creator)?.avatar;
    const avatar = v.avatar ?? (listed ? parseAvatar({ version: 1, pixels: listed }) : undefined);
    return { ...v, avatar, joined: v.joined.filter(a => banned[a] === undefined) };
  }), [allGroupEvents, invites, account, decisions, moderation, listings]);
  // Local departures cover the immediate post-send refresh; authenticated history covers restored devices.
  const requestDepartures = useMemo(() => {
    const departed: Record<string, number> = {};
    for (const [id, d] of Object.entries(decisions)) if (d.status === 'left') departed[id] = d.at;
    for (const e of allGroupEvents) {
      if (e.from === account && e.control.kind === 'leave' && eventFromMember(e, invites, account)) {
        departed[e.control.id] = Math.max(departed[e.control.id] ?? 0, e.time);
      }
    }
    return departed;
  }, [decisions, allGroupEvents, invites, account]);
  // A departure consumes old requests, but a fresh rejoin remains pending until owner approval.
  const requestOutcomes = useMemo(() => roomRequestOutcomes(roomRequests, roomInviteEvents, account,
     new Set(inviteViews.filter(v => !v.isCreator && v.status !== 'left').map(v => v.invite.id)), requestDepartures), [roomRequests, roomInviteEvents, account, inviteViews, requestDepartures]);
  const requestNotes = useMemo(() => roomRequestNotes(roomRequests, roomInviteEvents, account, requestOutcomes), [roomRequests, roomInviteEvents, account, requestOutcomes]);
  useEffect(() => {
    const storeKey = `cheesecrypt-room-outcomes-${account}`;
    let seen: Record<string, string> = {};
    try { const raw: unknown = JSON.parse(cryptStorage.getItem(storeKey) || '{}'); if (raw && typeof raw === 'object' && !Array.isArray(raw)) seen = raw as Record<string, string>; } catch { /* reset */ }
    let changed = false;
    for (const [id, outcome] of Object.entries(requestOutcomes)) {
      const tag = `${outcome}:${roomRequests[id]?.time ?? 0}`;
      if (outcome === 'pending' || seen[id] === tag) continue;
      const name = roomRequests[id]?.name ?? viewById(id)?.name ?? 'the room';
      const said = requestNotes[id] ? ` They said: “${requestNotes[id]}”` : '';
      toast(outcome === 'accepted'
        ? { title: `✅ Request accepted: ${name}`, description: `An invite is waiting in your Groups. Open it to Join or Decline.${said}` }
        : { title: `❌ Request declined: ${name}`, description: `The room owner declined your request to join.${said}`, variant: 'destructive' });
      seen[id] = tag; changed = true;
    }
    if (changed) try { cryptStorage.setItem(storeKey, JSON.stringify(seen)); } catch { /* storage unavailable */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestOutcomes, requestNotes, account]);
  const requestRow = (id: string) => {
    const r = roomRequests[id], outcome = requestOutcomes[id];
    if (!r || !outcome || outcome === 'accepted') return null;
    return <li key={`request:${id}`} className="flex items-center gap-1" aria-label={`Join request ${outcome}`}>
      <div className="flex flex-1 min-w-0 items-center gap-2 px-3 py-2">
        <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center text-2xl">{outcome === 'declined' ? '❌' : '⏳'}</span>
        <span className="min-w-0"><span className="block text-sm break-words">{r.name ?? 'Public room'}</span>
          <span className={cn('block text-[10px]', outcome === 'declined' ? 'text-destructive' : 'text-cheese')}>
            {outcome === 'declined' ? `Request declined by ${roomOwnerName(r.creator, id)}` : `Request pending · waiting for ${roomOwnerName(r.creator, id)}`}
          </span>
          {outcome === 'declined' && requestNotes[id] && <span className="block text-[11px] italic text-muted-foreground break-words">“{requestNotes[id]}”</span>}</span>
      </div>
      {outcome === 'declined' && <Button variant="ghost" size="icon" aria-label="Dismiss declined request" title="Dismiss"
        className="h-7 w-7 shrink-0 text-muted-foreground" onClick={() => setRoomRequests(removeRoomRequest(account, id))}><X className="h-3.5 w-3.5" /></Button>}
    </li>;
  };
  /** The room owner's public username from their listing (display only), else their known name or account. */
  function roomOwnerName(creator: string, roomId: string) {
    const l = listings.find(x => x.id === roomId && x.creator === creator);
    return l?.creatorName || nameFor(creator);
  }
  const myRoomIds = useMemo(() => inviteViews.filter(v => v.isCreator && v.status === 'joined').map(v => v.invite.id), [inviteViews]);
  const listedIds = useMemo(() => listedRoomIds(account, listings, myRoomIds, localListings), [account, listings, myRoomIds, localListings]);
  /** Owned rooms whose shared key is still held by someone who left after it was issued. */
  const rotateDue = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const v of inviteViews) {
      const id = v.invite.id, rk = roomKeysNow[id];
      if (!v.isCreator || v.status !== 'joined' || !listedIds.has(id) || !rk) continue;
      const gone = leftSinceRoomKey(ownerLeaveNotices(cg2Events, invites, id, account), v.left.filter(a => moderation[id]?.bans[a] === undefined), rk.since);
      if (gone.length) out[id] = gone;
    }
    return out;
  }, [inviteViews, roomKeysNow, listedIds, cg2Events, invites, account, moderation]);
  /** Accounts known only through an invite group; they stay out of Friends and key discovery until a friend request is accepted. */
  const groupOnly = useMemo(() => {
    const s = new Set<string>();
    Object.values(invites).forEach(g => g.members.forEach(m => { if (m.account !== account && !contacts[m.account]) s.add(m.account); }));
    return s;
  }, [invites, account, contacts]);
  // Profile notes and group notices update state and never appear as chat messages or unread badges.
  // Invite-group messages show only when they come from a member with that member's invite key.
  const editableConversations = useMemo(() => (roomEntries.length || burnerEntries.length ? [...decoded, ...roomEntries, ...burnerEntries] : decoded).filter(c => {
    if (isProfileNote(c.text) || isRotateNotice(c.text) || isPqcNotice(c.text)) return false;
    if (c.burner) return true; // an ephemeral thread: the other account need not be a friend
    if (!c.igroup) return !!c.group || !!contacts[c.from === account ? c.to : c.from];
    if (c.control && c.control.kind !== 'msg') return false;
    if (!c.usedKey) return false;
    const view = inviteViews.find(v => v.invite.id === c.igroup);
    // A room I left or was removed from is no longer drawn or counted here; its stored history is untouched.
    return !!view && view.status !== 'declined' && !departedRoom(view, account, moderation[view.invite.id]) && !!eventFromMember({ key: c.key, txId: c.txId, time: c.time, from: c.from, to: c.to, control: { kind: 'joined', id: c.igroup }, usedKey: c.usedKey }, invites, account);
  }), [decoded, roomEntries, burnerEntries, inviteViews, invites, account, contacts, moderation]);
  const edited = useMemo(() => {
    const originals = moderateMessages(editableConversations, moderation);
    const collapsed = collapsedKeys(originals, moderation);
    const targets = new Map(originals.map(m => [m.key, editTarget(m)]));
    const result = applyEdits(originals);
    return { ...result, targets, messages: applyCollapses(moderateMessages(result.messages, moderation), collapsed), log: result.log.filter(e => !e.original.igroup || !restrictedAt(moderation[e.original.igroup], e.original.from, e.original.time) && !restrictedAt(moderation[e.original.igroup], e.original.from, e.at)) };
  }, [editableConversations, moderation]);
  // Older originals may fall behind a recent edit; read further before resolving them.
  useEffect(() => {
    if (!memos.length || depth >= MAX_HISTORY_PAGES) return;
    const oldest = Math.min(...memos.map(m => m.time));
    if ((listedIds.size > 0 && clock - oldest < 72 * 60 * 60 * 1000) || editableConversations.some(m => !m.burner && m.text?.startsWith('\u0005E1:') && !edited.log.some(e => e.replacement.editTxId === m.txId))) setDepth(d => Math.min(MAX_HISTORY_PAGES, d + 1));
  }, [memos, depth, listedIds, clock, editableConversations, edited]);
  // Reactions are control rows: kept out of chat, unread counts, search and replies.
  const reactionRows = useMemo(() => edited.messages.filter(m => isReaction(m.text)), [edited.messages]);
  const allConversations = useMemo(() => edited.messages.filter(m => !isReaction(m.text)), [edited.messages]);
  // Ephemeral threads stay out of everything kept per chat on this device (read markers, unread and reply counts).
  const conversations = useMemo(() => allConversations.some(m => m.burner) ? allConversations.filter(m => !m.burner) : allConversations, [allConversations]);
  useEffect(() => {
    // Restore retained policies on another device by reading the bounded history window in full.
    if (Object.keys(invites).length && loaded && depth < MAX_HISTORY_PAGES) setDepth(d => Math.max(d + 1, loadedDepth.current));
  }, [invites, loaded, depth]);
  const cancelEdit = () => { setEditingMessage(null); setText(''); setReplyingTo(null); };
  useEffect(() => { setEditingMessage(null); setText(''); }, [active]);
  const beginEdit = (m: ConversationEntry) => {
    const original = editableConversations.find(x => x.key === m.key);
    if (!original || !canEdit(original, account) || busy) return;
    setEditingMessage(original); setReplyingTo(parseReply(m.text)); setText(parseReply(m.text)?.body ?? m.text ?? '');
    setTimeout(() => composerRef.current?.focus({ preventScroll: true }), 0);
  };
  const partners = useMemo(() => {
    const s = new Set(Object.keys(contacts));
    return [...s].filter(name => !removedContacts.includes(name) && !blocked.includes(name) && !groupOnly.has(name)).sort();
  }, [contacts, visibleMemos, account, removedContacts, blocked, groupOnly]);
  const requestCandidates = useMemo(() => inboxCandidates(visibleMemos, account,
    new Set([...Object.keys(contacts), ...groupOnly, ...blocked, ...removedContacts, ...groups.flatMap(g => g.members)])),
    [visibleMemos, account, contacts, groupOnly, blocked, removedContacts, groups]);
  const { data: requestKeys = {} } = useQuery({
    queryKey: ['crypt-inbox-keys', account, key?.publicKey, requestCandidates],
    // Also looked up while I list a room, but then only used to read join requests (never message requests).
    enabled: (publicInbox || listedIds.size > 0) && !!key && requestCandidates.length > 0,
    queryFn: async () => {
      const found: Record<string, string> = {};
      // Sequential and bounded; history polls never trigger a new lookup for an unchanged candidate list.
      for (const from of requestCandidates) {
        try { const pub = await lookupPublishedKey(from); if (pub) found[from] = pub; } catch { /* next foreground retry */ }
      }
      return found;
    },
    staleTime: 60_000, refetchInterval: 60_000, retry: false,
  });
  const messageRequests = useMemo(() => publicInbox && key ? decodeInboxRequests(visibleMemos, key,
    Object.fromEntries(requestCandidates.flatMap(from => requestKeys[from] ? [[from, requestKeys[from]]] : [])), requestDeclines) : [],
    [publicInbox, key, visibleMemos, requestCandidates, requestKeys, requestDeclines]);
  const strangerJoinEvents = useMemo(() => key && listedIds.size ? decodeRoomEvents(visibleMemos, key,
    Object.fromEntries(requestCandidates.flatMap(from => requestKeys[from] ? [[from, requestKeys[from]]] : []))) : [],
    [key, listedIds, visibleMemos, requestCandidates, requestKeys]);
  const joinRequests = useMemo(() => collectJoinRequests([...cg2Events, ...strangerJoinEvents], account, listedIds,
    Object.fromEntries(inviteViews.map(v => [v.invite.id, v.invite.members.map(m => m.account).filter(a => !v.left.includes(a))])), blocked, joinDeclines),
    [cg2Events, strangerJoinEvents, account, listedIds, inviteViews, blocked, joinDeclines]);
  const isRejoinRequest = (r: JoinRequest) => !!inviteViews.find(v => v.invite.id === r.groupId)?.left.includes(r.from);
  const reviewJoin = (r: JoinRequest) => { setActive(`group:${r.groupId}`); setGroupsOpen(true); setListHidden(false); };
  useCryptJoinAlerts(account, joinRequests, !!key && loaded,
    r => `🌐 ${isRejoinRequest(r) ? 'Rejoin' : 'Join'} request: ${nameFor(r.from)} · ${inviteViews.find(v => v.invite.id === r.groupId)?.name ?? 'your room'}`, reviewJoin);
  const openJoin = (r: JoinRequest) => { setJoinNote(''); setAcceptingJoin(r); };
  const openDecline = (r: JoinRequest) => { setJoinNote(''); setDecliningJoin(r); };
  const blockJoin = (r: JoinRequest) => { setJoinDeclines(declineJoin(account, r.groupId, r.from, r.time)); blockAccount(r.from); };
  const joinRequestPanel = (requests: JoinRequest[], label?: string) => <JoinRequests requests={requests} label={label}
    nameFor={nameFor} roomName={id => inviteViews.find(v => v.invite.id === id)?.name ?? 'a room'} isRejoin={isRejoinRequest}
    roomFull={(id, requester) => (invites[id]?.members.length ?? MAX_PUBLIC_ROOM_MEMBERS) >= MAX_PUBLIC_ROOM_MEMBERS && !inviteViews.find(v => v.invite.id === id)?.left.includes(requester)}
    shieldNote={r => { const st = joinShield(r); return st.quantum ? { ok: !st.blocked, text: st.blocked ? st.blocked : st.ready === 'link' ? 'Quantum Shield link ready' : 'Request carries a Quantum Shield key' } : undefined; }}
    onAccept={openJoin} onDecline={openDecline} onBlock={blockJoin} />;
  // A member who accepted my friend request becomes a friend with the key their group introduced.
  useEffect(() => {
    let changed = false;
    for (const v of inviteViews) for (const a of v.accepted) {
      const pub = v.invite.members.find(m => m.account === a)?.publicKey;
      if (!pub || contacts[a] || removedContacts.includes(a) || blocked.includes(a)) continue;
      saveContact(account, a, pub); queueFriendBackup(a); changed = true;
    }
    if (changed) setContacts(loadContacts(account));
  }, [inviteViews, contacts, removedContacts, blocked, account, queueFriendBackup]);
  const profileNotes = useMemo(() => latestProfiles(decoded.filter(c => !c.group && !c.missing), account), [decoded, account]);
  useEffect(() => {
    let changed = false;
    for (const [from, note] of Object.entries(profileNotes)) {
      if (!contacts[from]) continue;
      if ((names[from] ?? '') === (note.displayName ?? '') && avatars[from]?.pixels === note.avatar.pixels && (bios[from] ?? '') === (note.bio ?? '')) continue;
      saveContact(account, from, contacts[from], note.avatar, note.displayName ?? '', note.bio ?? ''); changed = true;
    }
    if (changed) { setAvatars(loadContactAvatars(account)); setNames(loadCryptNames(account)); setBios(loadCryptBios(account)); }
  }, [profileNotes, contacts, names, avatars, bios, account]);
  // A friend's key rotation: accepted only from a complete notice opened with their CURRENT key.
  useEffect(() => {
    const changes = pendingContactRotations(decoded, account, contacts, previousKeys);
    let changed = false;
    for (const c of changes) if (applyContactRotation(account, c.from, c.publicKey)) changed = true;
    if (changed) { setContacts(loadContacts(account)); setPreviousKeys(loadPreviousKeys(account)); }
  }, [decoded, contacts, previousKeys, account]);
  // My rotation: friends not yet told my new key get a notice (from my old key) inside their next message.
  const pendingFriends = useMemo(() => key ? unannouncedFriends(key, contacts, rotation, blocked) : [], [key, contacts, rotation, blocked]);
  /** `stealth` (a private chat set to stealth delivery) addresses the notice to eosio.null like the message it rides with. */
  const rotationNotices = (to: string[], stealth = false) => {
    const list = key ? to.filter(r => pendingFriends.includes(r) && contacts[r]) : [];
    const now = Date.now();
    const memos = key ? list.map(r => noticeMemos(key, contacts[r], now)) : [];
    return { list, parts: memos.reduce((n, m) => n + m.length, 0),
      actions: list.flatMap((r, i) => buildSendMessageActions(account, stealth ? ROOM_STREAM_TO : r, memos[i] ?? [], [permission], false, i === 0)) };
  };
  const bulkNoticeFriends = useMemo(() => { const hidden = stealthFriends(footprint, account); return hidden.length ? pendingFriends.filter(f => !hidden.includes(f)) : pendingFriends; }, [pendingFriends, footprint, account]);
  const noteAnnounced = (list: string[]) => {
    if (!key || !list.length) return;
    markAnnounced(account, key.publicKey, list); setRotation(loadRotation(account));
  };
  // My key as pinned by each room roster (any room not declined): those keys are kept so the rooms keep working.
  const roomKeys = useMemo(() => {
    const out: Record<string, number> = {};
    for (const v of inviteViews) {
      if (v.status === 'declined') continue;
      const mine = v.invite.members.find(m => m.account === account)?.publicKey;
      if (mine) out[mine] = (out[mine] ?? 0) + 1;
    }
    return out;
  }, [inviteViews, account]);
  // Friends in stealth chats are told inside their next stealth message, never by the direct bulk notice.
  const rot = useCryptKeyRotation({ account, key, lockedFile, setKey, setLockedFile, signer, vault, contacts, pendingFriends: bulkNoticeFriends, roomKeys,
    setRotation, executeTransaction, permission, toast, clock });
  // Owner↔member links of rooms that require Quantum Shield: members of my rooms, requesters, and the owners of rooms I am in.
  const shieldPairs = useMemo<ShieldPair[]>(() => {
    const out: ShieldPair[] = [];
    for (const g of Object.values(invites)) {
      const mine = memberKey(g, account);
      if (!mine || !quantumRooms[g.id]?.on) continue;
      if (g.creator === account) { for (const m of g.members) if (m.account !== account) out.push({ peer: m.account, theirPub: m.publicKey, myPub: mine }); }
      else { const owner = memberKey(g, g.creator); if (owner) out.push({ peer: g.creator, theirPub: owner, myPub: mine }); }
    }
    for (const r of joinRequests) {
      const mine = invites[r.groupId] ? memberKey(invites[r.groupId], account) : undefined;
      if (mine && quantumRooms[r.groupId]?.on) out.push({ peer: r.from, theirPub: r.publicKey, myPub: mine });
    }
    return out;
  }, [invites, quantumRooms, joinRequests, account]);
  const pq = useCryptQuantum({ account, key, lockedFile, setKey, setLockedFile, decoded, contacts, vault, signer, roomPairs: shieldPairs, memos: visibleMemos });
  const isQuantumRoom = (id: string) => !!quantumRooms[id]?.on;
  /** Sealing key of my Quantum Shield link with another member of `g`, on the keys the roster pins. */
  const memberShieldKey = (g: InviteGroup, member: string): MaskedKey | null => {
    const mine = memberKey(g, account), theirs = memberKey(g, member);
    return mine && theirs ? pq.roomKeyFor(theirs, mine) : null;
  };
  const [pqUpgradeOpen, setPqUpgradeOpen] = useState(false);
  /** Ephemeral chat start screen: `peer` is a friend picked from their chat, or null to type an account. */
  const [burnerStart, setBurnerStart] = useState<{ peer: string | null } | null>(null);
  /** Newest message seen per ephemeral thread; memory only, like the threads themselves. */
  const [burnerSeen, setBurnerSeen] = useState<Record<string, number>>({});
  /**
   * One hidden ephemeral-chat notice (proposal, accept or end): an ordinary one-part message under the two
   * long-term keys. `direct` addresses it to the account itself, which only a notice to a non-friend needs
   * before the session exists; everything else goes to eosio.null. Always paid by this account (BURNER_PAID).
   */
  const sendBurnerNotice = async (peer: string, peerPub: string, text: string, direct: boolean): Promise<boolean> => {
    if (!key) return false;
    const actions = buildSendMessageActions(account, direct ? peer : ROOM_STREAM_TO, [encryptMemo(text, peerPub, key.secretKey)], [permission], false);
    const r = await executeTransaction(actions, { showSuccessToast: false, showErrorToast: false }, BURNER_PAID);
    if (r.success && r.txId) { [2000, 5000, 10000].forEach(ms => setTimeout(poll, ms)); return true; }
    setSendDeclined(r.error?.message ?? 'The transaction could not be confirmed.');
    return false;
  };
  const burnerReady = (): boolean => {
    if (!key || busy) return false;
    if (!agreed) { toast({ title: 'Tick the Terms of Use box below the chat first', variant: 'destructive' }); return false; }
    return true;
  };
  /** Proposes an ephemeral chat to a friend or to any account with a published key. */
  const startBurner = async (peer: string) => {
    if (!burnerReady()) return;
    if (!ACCOUNT_RE.test(peer) || peer === account) { toast({ title: 'Enter a valid WAX account', variant: 'destructive' }); return; }
    if (blocked.includes(peer)) { toast({ title: `${peer} is blocked`, description: 'Unblock them first if you want an Ephemeral (Burner) Chat with them.', variant: 'destructive' }); return; }
    const phase = burner.statusFor(peer).state.phase;
    if (phase === 'active' || phase === 'outgoing') { toast({ title: `You already have ${phase === 'active' ? 'an Ephemeral (Burner) Chat' : 'a proposal waiting'} with ${nameFor(peer)}` }); return; }
    setBusy(true);
    let request: ReturnType<typeof burner.begin> | null = null;
    try {
      let pub: string | null = contacts[peer] ?? null;
      if (!pub) {
        try { pub = await lookupPublishedKey(peer); } catch { toast({ title: 'Key lookup failed', description: 'History servers did not answer. Try again shortly.', variant: 'destructive' }); return; }
        if (!pub) { toast({ title: `${peer} has not published a key`, description: 'An Ephemeral (Burner) Chat needs their CHEESECrypt key. Ask them to publish it, or add them as a friend from their key file.' }); return; }
      }
      request = burner.begin(peer, pub);
      // The one-time key is kept only once the proposal really went out.
      if (await sendBurnerNotice(peer, pub, request.text, !contacts[peer])) toast({ title: 'Ephemeral (Burner) Chat proposed', description: `It opens once ${nameFor(peer)} accepts. Keep this tab open until then.` });
      else request.cancel();
    } catch (e) { request?.cancel(); setSendDeclined((e as Error).message); }
    finally { setBusy(false); }
  };
  const acceptBurner = async (peer: string) => {
    if (!burnerReady()) return;
    let answer: ReturnType<typeof burner.accept>;
    try { answer = burner.accept(peer); } catch (e) { toast({ title: 'Ephemeral (Burner) Chat', description: (e as Error).message, variant: 'destructive' }); return; }
    setBusy(true);
    try {
      if (await sendBurnerNotice(peer, answer.peerPub, answer.text, false)) {
        answer.commit(); setActive(burnId(peer)); setText('');
        toast({ title: 'Ephemeral (Burner) Chat open', description: 'Its messages stay in this temporary thread and vanish when it ends.' });
      } else answer.abort();
    } catch (e) { answer.abort(); setSendDeclined((e as Error).message); }
    finally { setBusy(false); }
  };
  /** Overwrites this tab's key for the session first, then tells the other account so their side is overwritten too. */
  const endBurner = async (peer: string, sid: string, done: string) => {
    if (!key) return;
    const peerPub = burner.pubOf(peer);
    const hadSession = burner.statusFor(peer).state.phase === 'active';
    const text = burner.end(peer, sid);
    if (editingMessage?.burner) cancelEdit();
    if (active === burnId(peer)) { setActive(null); setText(''); }
    if (!peerPub) return;
    setBusy(true);
    try {
      // A proposal to a non-friend was addressed to them, so its cancellation is too; they read nothing else from me yet.
      if (await sendBurnerNotice(peer, peerPub, text, !contacts[peer] && !hadSession)) toast({ title: done });
      else toast({ title: 'Your side is shredded, but the other side was not told', description: `${nameFor(peer)} still holds the key until they end it, lock, close the tab or 24 hours pass.`, variant: 'destructive' });
    } catch (e) { setSendDeclined((e as Error).message); }
    finally { setBusy(false); }
  };
  const pqFileRef = useRef<LockedKeyFile | null>(null);
  /** One-time Quantum Shield handshake notice: classical-encrypted, hidden from the chat, ordinary per-part fees. */
  const sendQuantumNotice = async (kind: 'offer' | 'accept') => {
    if (!key || !active || !contacts[active] || busy) return;
    if (!agreed) { toast({ title: 'Tick the Terms of Use box below the chat first', variant: 'destructive' }); return; }
    let text: string;
    try { text = kind === 'offer' ? pq.offerText(active) : pq.acceptText(active); }
    catch (e) { toast({ title: 'Quantum Shield', description: (e as Error).message, variant: 'destructive' }); return; }
    const parts = splitMessage(text);
    if (!window.confirm(`${kind === 'offer' ? 'Test' : 'Accept'} experimental Quantum Shield with ${nameFor(active)}? Not independently reviewed: use non-sensitive test messages. This sends ${parts.length} message parts (${messageCost(parts.length)}). ${kind === 'offer' ? 'Your friend must accept before it turns on.' : 'Both devices must keep their updated key backups.'} Private groups keep their current encryption.`)) return;
    setBusy(true);
    try {
      const actions = buildSendMessageActions(account, isStealthChat(footprint, account, active) ? ROOM_STREAM_TO : active, parts.map(p => encryptMemo(p, contacts[active], key.secretKey)), [permission], false);
      const r = await executeTransaction(actions, { showSuccessToast: false, showErrorToast: false });
      if (r.success && r.txId) {
        toast({ title: kind === 'offer' ? 'Quantum Shield request sent' : 'Quantum Shield accepted', description: kind === 'offer' ? `It turns on once ${nameFor(active)} accepts.` : 'It turns on once the handshake shows on-chain.' });
        [2000, 5000, 10000].forEach(ms => setTimeout(poll, ms));
      } else setSendDeclined(r.error?.message ?? 'The transaction could not be confirmed.');
    } catch (e) { setSendDeclined((e as Error).message); }
    finally { setBusy(false); }
  };
  const [rotateStep, setRotateStep] = useState<'create' | 'announce' | null>(null);
  const startRotation = () => {
    if (!canLock) { toast({ title: 'Anchor needed', description: ANCHOR_REQUIRED, variant: 'destructive' }); return; }
    setPrivacyOpen(false); setRotateStep('create');
  };
  const confirmRotateCreate = async () => {
    setBusy(true);
    try {
      const r = await rot.createRotatedKey();
      toast({ title: 'New key locked', description: r.savedToFolder ? 'Your key folder backup was updated.' : 'An updated backup file was downloaded. Keep it safe and never share it.' });
      setRotateStep('announce');
    } catch (e) { toast({ title: 'Key not rotated', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  const confirmRotateAnnounce = async (publish: boolean) => {
    setBusy(true);
    try { if (await rot.announce(publish)) setRotateStep(null); }
    catch (e) { toast({ title: 'Could not send', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    setGroups(current => {
      const merged = mergeGroups(current, conversations.flatMap(m => m.group ? [m.group] : []));
      if (merged.length === current.length) return current;
      saveGroups(account, merged);
      return merged;
    });
  }, [conversations, account]);
  useEffect(() => {
    let cancelled = false;
    const names = new Set<string>();
    // Only existing legacy groups may discover member keys automatically. Strangers require explicit acceptance.
    groups.forEach(g => g.members.forEach(m => { if (m !== account) names.add(m); }));
    const discover = async () => {
      for (const name of names) {
        if (contacts[name] || groupOnly.has(name) || blocked.includes(name) || loadRemovedContacts(account).includes(name) || !ACCOUNT_RE.test(name) || cancelled) continue;
        try {
          const pub = await lookupPublishedKey(name);
          if (pub && !cancelled && !loadBlocked(account).includes(name) && !loadContacts(account)[name] && !loadRemovedContacts(account).includes(name)) {
            saveContact(account, name, pub); setContacts(loadContacts(account));
          }
        } catch { /* A friend’s public key file remains the fallback. */ }
      }
    };
    discover();
    return () => { cancelled = true; };
  }, [groups, account, groupOnly, blocked, contacts]);
  const activeGroup = groups.find(g => `group:${g.id}` === active);
  const activeInvite: InviteGroupView | undefined = activeGroup ? undefined : inviteViews.find(v => `group:${v.invite.id}` === active);
  /** The other account when the open chat is a temporary ephemeral thread (cryptBurner.ts). */
  const burnPeer = burnPeerOf(active);
  // Experimental, per-contact opt-in through the offer/accept confirmations; never enabled by resealing alone.
  const pqState = active && contacts[active] && !activeGroup && !activeInvite ? pq.stateFor(active) : null;
  const activeModeration = activeInvite ? moderation[activeInvite.invite.id] : undefined;
  // The open room's public listing (if it has one), so members can report it to CHEESEHub, including its owner or admins.
  const activeListing = useMemo(() => activeInvite ? listings.find(l => l.id === activeInvite.invite.id && l.creator === activeInvite.invite.creator) : undefined, [activeInvite, listings]);
  // A Quantum Shield room never falls back to one ordinary-encrypted copy per member: without a shielded key, text waits.
  const activeQuantum = !!activeInvite && isQuantumRoom(activeInvite.invite.id);
  const shieldBlocked = activeQuantum && !roomKeysNow[activeInvite.invite.id]?.shielded;
  const roomBanned = activeModeration?.bans[account] !== undefined;
  // Leaving or being removed closes the room here; the public search is the only way back.
  const activeDeparted = !!activeInvite && departedRoom(activeInvite, account, activeModeration);
  useLayoutEffect(() => { if (activeDeparted) { setActive(null); setText(''); } }, [activeDeparted]);
  const roomMutedUntil = mutedUntil(activeModeration, account, clock);
  const roomRestricted = roomBanned || !!roomMutedUntil;
  const myRoomRole = !activeInvite || activeInvite.status !== 'joined' ? 'member' : activeInvite.isCreator ? (listedIds.has(activeInvite.invite.id) ? 'owner' : 'member') : roomRole(activeModeration, activeInvite.invite, account, clock);
  const collapseTarget = (m: ConversationEntry) => {
    const target = edited.targets.get(m.key);
    if (!activeInvite || myRoomRole === 'member' || !target || !m.txId || m.missing || busy) return null;
    return myRoomRole === 'owner' || canCollapseAuthor(activeModeration, activeInvite.invite, account, m.from, clock) ? target : null;
  };
  const reportAction = (m: ConversationEntry) => {
    const target = edited.targets.get(m.key);
    if (!activeInvite || activeInvite.status !== 'joined' || myRoomRole === 'owner' || busy || roomRestricted || !target || !m.txId || m.missing || m.from === account || m.from === activeInvite.invite.creator || !activeModeration?.listed) return undefined;
    return { toOwner: myRoomRole === 'admin', onReport: () => setPendingModeration({ id: activeInvite.invite.id, member: m.from, action: 'report', target }) };
  };
  // Right-click moderation of a message's author; mirrors what moderationPlan accepts.
  const authorModeration = (m: ConversationEntry) => {
    if (!activeInvite || myRoomRole === 'member' || busy || m.from === account || m.from === activeInvite.invite.creator) return {};
    const id = activeInvite.invite.id, g = activeInvite.invite, state = activeModeration;
    if (!g.members.some(x => x.account === m.from) || state?.bans[m.from] !== undefined) return {};
    const owner = myRoomRole === 'owner';
    const muteState = state ?? { listed: true, protected: [], bans: {}, mutes: {}, admins: [], collapses: {} };
    return {
      onMute: canMuteMember(muteState, g, account, m.from, clock) ? (minutes: MuteMinutes) => setPendingModeration({ id, member: m.from, action: 'mute', minutes }) : undefined,
      ban: owner ? { disabled: founderBadges(state, g, true).includes(m.from), onBan: () => setPendingModeration({ id, member: m.from, action: 'ban' }) } : undefined,
      founderGrant: owner && listedIds.has(id) && !founderBadges(state, g, true).includes(m.from) && founderBadges(state, g, true).length < MAX_FOUNDERS ? { onGrant: () => setPendingModeration({ id, member: m.from, action: 'founder' }) } : undefined,
      adminToggle: owner ? { isAdmin: !!state?.admins.includes(m.from), onToggle: () => setPendingModeration({ id, member: m.from, action: state?.admins.includes(m.from) ? 'unadmin' : 'admin' }) } : undefined,
    };
  };
  const leaveNotices = useMemo(() => activeInvite ? ownerLeaveNotices(cg2Events, invites, activeInvite.invite.id, account) : [], [activeInvite, cg2Events, invites, account]);
  const chatJoinRequests = activeInvite?.isCreator ? joinRequests.filter(r => r.groupId === activeInvite.invite.id) : [];
  const requestPills = (before: number, after = -Infinity) => chatJoinRequests.filter(r => r.time <= before && r.time > after)
    .map(r => <li key={`join:${r.groupId}:${r.from}:${r.time}`}>{joinRequestPanel([r], `Chat request from ${r.from}`)}</li>);
  const inviteKeys = useMemo(() => activeInvite ? Object.fromEntries(activeInvite.invite.members.map(m => [m.account, m.publicKey])) : {}, [activeInvite]);
  const currentRecipients = activeInvite ? activeInvite.joined.filter(m => m !== account) : activeGroup ? activeGroup.members.filter(m => m !== account) : burnPeer ? [burnPeer] : active ? [active] : [];
  // Edits go to the original recipients, not newly joined members who never received the original.
  const originalRecipients = useMemo(() => {
    if (!editingMessage || !key) return [];
    if (editingMessage.burner) return burnPeer ? [burnPeer] : [];
    const candidates = [...new Set(visibleMemos.filter(m => m.from === account && m.txId === editingMessage.txId).map(m => m.to))];
    return candidates.filter(to => decodeConversations(visibleMemos.filter(m => m.from === account && m.to === to), key, contacts, clock, scoped, previousKeys)
      .some(m => m.igroup === editingMessage.igroup && m.group?.id === editingMessage.group?.id && editTarget(m) === editTarget(editingMessage)));
  }, [editingMessage, key, visibleMemos, account, contacts, clock, scoped, previousKeys, burnPeer]);
  const recipients = (editingMessage ? originalRecipients : currentRecipients).filter(a => activeModeration?.bans[a] === undefined);
  const missingKeys = activeInvite || burnPeer ? [] : recipients.filter(m => !contacts[m]);
  rainScope.current += `|${JSON.stringify([currentRecipients, blocked, activeModeration, activeInvite ? roomKeysNow[activeInvite.invite.id]?.epoch : null])}`;
  // Stealth delivery and size padding (cryptStealth.ts). Padding is chosen per chat and covers the single-copy
  // sends only: private chats and shared-key rooms; per-member group copies are left as they are. A shared-key
  // room follows its owner's default until this device chooses for that room.
  const privateChat = !!active && !activeInvite && !activeGroup && !burnPeer;
  const stealthHere = privateChat && isStealthChat(footprint, account, active);
  // An ephemeral thread always uses stealth delivery, whatever the ordinary chat with that account does.
  const directTo = burnPeer || stealthHere ? ROOM_STREAM_TO : active;
  const singleCopy = privateChat || !!burnPeer;
  const burnerHere = burnPeer ? burner.statusFor(burnPeer) : null;
  const burnerLive = burnerHere?.state.phase === 'active' ? burnerHere.state : null;
  const burnerKey = burnPeer && burnerLive ? burner.sendKey(burnPeer) : null;
  const padCapable = singleCopy || (!!activeInvite && !!roomKeysNow[activeInvite.invite.id]);
  const roomPadDefault = !!activeInvite && roomPadDefaults[activeInvite.invite.id] === true;
  // An ephemeral thread follows the padding choice of the ordinary chat with that account.
  const padState = chatPadding(footprint, account, burnPeer ?? active ?? '', roomPadDefault);
  const paddingHere = padCapable && padState.on;
  const padByRoom = paddingHere && padState.byRoom;
  const fillerFor = (n: number) => paddingHere ? padCount(n) : 0;
  /** Sealed parts of one private-chat or ephemeral-thread send plus its filler; `riding` counts notice parts already in the transaction. */
  const sealDirectSend = (k: MessagingKey, to: string, textOut: string, riding = 0) => {
    assertPaddedParts(partCount(textOut), paddingHere, padByRoom);
    if (burnPeer && !burnerKey) throw new Error('This Ephemeral (Burner) Chat has ended.');
    // An ephemeral thread seals everything with its session key; an ordinary chat never does.
    const seal = (t: string) => burnPeer && burnerKey ? sealBurnerMemo(t, burnerKey) : encryptDirectMemo(t, contacts[to], k.secretKey);
    const memos = splitMessage(textOut).map(seal);
    return [...memos, ...padMemos(fillerFor(memos.length + riding), seal)];
  };
  const sealRoomSend = (rk: RoomKey, textOut: string) => {
    assertPaddedParts(partCount(encodeGroupText(rk.room, textOut)), paddingHere, padByRoom);
    const memos = sealRoomText(rk, account, textOut);
    return [...memos, ...padMemos(fillerFor(memos.length), t => sealRoomPart(rk, account, t))];
  };
  useEffect(() => { setReplyingTo(null); }, [active]);
  const inThread = (m: ConversationEntry) => burnPeer ? !!m.burner && ((m.from === account && m.to === burnPeer) || (m.from === burnPeer && m.to === account))
    : activeInvite ? m.igroup === activeInvite.invite.id : activeGroup
    ? m.group?.id === activeGroup.id && m.group.members.join(',') === activeGroup.members.join(',')
    : isDirectMessage(m, account, active);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const thread = useMemo(() => orderRainMessages((burnPeer ? allConversations : conversations).filter(inThread)), [allConversations, conversations, activeInvite, activeGroup, account, active]);
  // Ephemeral threads: unread counts live in memory only, and a thread closes itself once its session is gone.
  const burnerUnread = useMemo(() => {
    const out: Record<string, number> = {};
    for (const m of allConversations) if (m.burner && m.from !== account && m.time > (burnerSeen[m.from] ?? 0)) out[m.from] = (out[m.from] ?? 0) + 1;
    return out;
  }, [allConversations, account, burnerSeen]);
  useEffect(() => {
    if (!burnPeer) return;
    const newest = thread.reduce((t, m) => m.from === burnPeer ? Math.max(t, m.time) : t, 0);
    if (newest > (burnerSeen[burnPeer] ?? 0)) setBurnerSeen(prev => ({ ...prev, [burnPeer]: newest }));
  }, [burnPeer, thread, burnerSeen]);
  useEffect(() => {
    if (!burnPeer || burnerLive) return;
    setActive(null); setText('');
    toast({ title: 'Ephemeral (Burner) Chat ended', description: 'Its messages can no longer be read here.' });
  }, [burnPeer, burnerLive, toast]);
  // A fresh proposal is announced once, since the chat list may be hidden.
  const burnerAnnounced = useRef(new Set<string>());
  useEffect(() => {
    for (const t of burner.threads) {
      const sid = t.status.incoming?.sid;
      if (!sid || burnerAnnounced.current.has(sid)) continue;
      burnerAnnounced.current.add(sid);
      toast({ title: `🔥 ${nameFor(t.peer)} proposes an Ephemeral (Burner) Chat`, description: 'Accept or decline it at the top of your chat list.' });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [burner.threads]);
  const canManagePins = !!activeInvite && activeInvite.status === 'joined' && canPinMessage(activeModeration, activeInvite.invite, account, clock);
  const pinViews = useMemo(() => activeInvite ? latestPins(roomPins[activeInvite.invite.id] ?? []).map(pin => resolvePin(pin, edited.messages, edited.targets, activeModeration, myRoomRole !== 'member')) : [], [activeInvite, roomPins, edited, activeModeration, myRoomRole]);
  useEffect(() => {
    if (privacyMode === 'maximum') return;
    const targets = new Set(Object.values(roomPins).flat().map(p => `${p.id}:${p.author}:${p.target}`));
    if (!targets.size) return;
    const originals = editableConversations.filter(m => m.igroup && targets.has(`${m.igroup}:${m.from}:${editTarget(m)}`));
    const edits = edited.log.filter(e => e.original.igroup && targets.has(`${e.original.igroup}:${e.original.from}:${editTarget(e.original)}`));
    const txs = new Set([...originals.map(m => m.txId), ...edits.map(e => e.replacement.editTxId)]);
    const incoming = mergeModerationMemos(visibleAll, mergeMemos(roomStreamCache ?? [], roomStream ?? [])).filter(m => txs.has(m.txId) && m.time < clock - 5 * 60_000);
    const next = mergePinHistory(account, pinHistory, incoming);
    if (next === pinHistory) return;
    savePinHistory(account, privacyMode, next);
    setPinHistory(loadPinHistory(account, privacyMode));
  }, [roomPins, editableConversations, edited.log, visibleAll, roomStreamCache, roomStream, clock, pinHistory, privacyMode, account]);
  const pinAction = (m: ConversationEntry) => {
    const target = edited.targets.get(m.key);
    if (!canManagePins || busy || !activeInvite || !target || !m.txId || m.missing || (m.control && m.control.kind !== 'msg')) return undefined;
    const existing = pinViews.find(v => v.pin.author === m.from && v.pin.target === target)?.pin;
    const pin: RoomPin = existing ?? { id: activeInvite.invite.id, author: m.from, target, messageTime: m.time, on: false, by: account, at: clock, txId: '' };
    return { on: pin.on, onToggle: () => setPendingPin(pin) };
  };
  const jumpToPin = (m: ConversationEntry) => {
    const node = findCryptMessageNode(listRef.current, m.key);
    if (!node) return false;
    const list = listRef.current;
    if (!list) return false;
    // Move only the chat list, not the outer page; do not touch reply receipts.
    list.scrollTo({ top: list.scrollTop + node.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 2 + node.clientHeight / 2, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    setPinFocus(m.key); nearBottom.current = false;
    return true;
  };
  // Delivery ticks: poll the irreversible block time only while one of my recent messages is still reversible.
  const [libSeen, setLibSeen] = useState<number | null>(null);
  const deliveryPending = thread.some(m => m.from === account && !!m.txId && m.time >= clock - DELIVERY_SETTLED_MS && deliveryState(m.time, libSeen) === 'sent');
  const libPolled = useCryptLib(deliveryPending);
  useEffect(() => { if (libPolled != null) setLibSeen(p => (p == null || libPolled > p ? libPolled : p)); }, [libPolled]);
  const libTime = libSeen;
  const threadReactions = activeReactions(reactionRows.filter(inThread), new Set(thread.map(m => targetRef(m.from, m.time))));
  const pillsByTarget = reactionPills(threadReactions, account);
  const rowForTarget = new Map(thread.map(m => [targetRef(m.from, m.time), { key: m.key, time: m.time }]));
  const searchMatches = useMemo(() => searchOpen ? findMatches(thread, searchQuery, revealed) : [], [searchOpen, thread, searchQuery, revealed]);
  const searchMatchSet = useMemo(() => new Set(searchMatches), [searchMatches]);
  const currentMatch = searchMatches.length ? searchMatches[Math.min(searchIndex, searchMatches.length - 1)] : null;
  useEffect(() => { setSearchIndex(Math.max(0, searchMatches.length - 1)); }, [searchQuery, active]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSearchOpen(false); setSearchQuery(''); }, [active]);
  useEffect(() => {
    if (currentMatch) findCryptMessageNode(listRef.current, currentMatch)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [currentMatch]);
  const stepSearch = (dir: 1 | -1) => { if (searchMatches.length) setSearchIndex(i => (Math.min(i, searchMatches.length - 1) + dir + searchMatches.length) % searchMatches.length); };

  // Unread badges: first load on this device marks existing history read; afterwards only newer incoming messages count.
  useEffect(() => {
    if (!loaded || !key || readMarks || folderMarks === undefined) return;
    const base = firstVisitMarks(baselineMarks(conversations, account), folderMarks);
    saveReadMarks(account, base); setReadMarks(base);
  }, [loaded, key, readMarks, folderMarks, conversations, account]);
  // Markers from the vault folder merge into this browser's (newest wins per chat).
  useEffect(() => {
    if (!readMarks || !folderMarks) return;
    const merged = mergeMarks(readMarks, folderMarks);
    if (!sameMarks(merged, readMarks)) { saveReadMarks(account, merged); setReadMarks(merged); }
  }, [folderMarks, readMarks, account]);
  // ...and this browser's markers are written back to the folder (re-read first so another device's newer marks survive).
  useEffect(() => {
    if (!vault || !readMarks || folderMarks === undefined) return;
    const id = window.setTimeout(async () => {
      if (!(await vaultWritable(vault, false).catch(() => false))) return;
      const onDisk = await readVaultMarks(vault, account);
      const next = mergeMarks(onDisk ?? {}, readMarks);
      if (onDisk && sameMarks(next, onDisk)) return;
      await writeVaultMarks(vault, account, next).catch(() => {});
    }, 1500);
    return () => clearTimeout(id);
  }, [vault, readMarks, folderMarks, account]);
  const unread = useMemo(() => readMarks ? unreadCounts(conversations, account, readMarks) : {}, [conversations, account, readMarks]);
  // Two badges per room: cheese yellow for unread messages, reply blue for replies and mentions.
  // Both stay on the open room and count down live as messages scroll into view (onRead advances the read marker).
  const badge = (id: string) => {
    const u = unread[id] ?? 0, r = replyUnread[id] ?? 0;
    if (!u && !r) return null;
    return <span className="ml-auto flex shrink-0 items-center gap-1">
      {u > 0 && <span aria-label={`${u} unread`} className="min-w-5 h-5 px-1.5 rounded-full text-[11px] font-bold leading-5 text-center bg-cheese text-primary-foreground">{u > 99 ? '99+' : u}</span>}
      {r > 0 && <span aria-label={`${r} unread replies or mentions`} data-reply="true" className="min-w-5 h-5 px-1.5 rounded-full text-[11px] font-bold leading-5 text-center bg-reply text-reply-foreground">@ {r > 99 ? '99+' : r}</span>}
    </span>;
  };
  /** Totals for chats other than the open one, shown on the show-sidebar arrow while the list is hidden. */
  const hiddenUnread = Object.entries(unread).reduce((n, [id, c]) => id === active ? n : n + c, 0);


  const listRef = useRef<HTMLOListElement | null>(null);
  const [listElement, setListElement] = useState<HTMLOListElement | null>(null);
  const bindList = useCallback((node: HTMLOListElement | null) => { listRef.current = node; setListElement(node); }, []);
  const nearBottom = useRef(true);
  const lastActive = useRef<string | null>(null);
  const newMarkerRef = useRef<HTMLLIElement | null>(null);
  // Snapshot of the chat's read marker at the moment it is opened, before it is marked read — the resume point.
  const readMarksRef = useRef<ReadMarks | null>(null);
  readMarksRef.current = readMarks;
  const resumeRef = useRef<{ id: string | null; at: number | null }>({ id: null, at: null });
  if (resumeRef.current.id !== active) {
    // A chat with no stored marker yet (late-loading room history, recovered room) resumes from the device's newest
    // marker, matching unreadCounts; it only resumes from the start when this device has no markers at all.
    const marks = readMarksRef.current;
    const mark = !active || !marks ? undefined : marks[active] ?? defaultMark(marks);
    resumeRef.current = { id: active, at: !active ? null : mark != null ? mark : (unread[active] ?? 0) > 0 ? 0 : null };
  }
  const resumeAt = resumeRef.current.id === active ? resumeRef.current.at : null;
  const firstNew = firstUnreadIndex(thread, resumeAt);
  const reactionSeenRef = useRef<(keys: string[]) => void>(() => {});
  // Nothing about an ephemeral thread is kept on this device: no read marker and no reply or reaction receipts.
  const navId = burnPeer ? null : active;
  const replyNavigation = useCryptReplyNavigation(account, navId, thread, resumeAt, listRef, (time) => {
    if (!active || burnPeer || !readMarks || time <= (readMarks[active] ?? 0)) return;
    const next = { ...readMarks, [active]: time };
    saveReadMarks(account, next); setReadMarks(next);
  }, listElement, (keys) => reactionSeenRef.current(keys));
  const replyUnread = useMemo(() => readMarks ? unreadReplies(conversations, account, readMarks) : {}, [conversations, account, readMarks, replyNavigation.pending]);
  const hiddenReplies = Object.entries(replyUnread).reduce((n, [id, c]) => id === active ? n : n + c, 0);
  const reactionNavigation = useCryptReactionNavigation(account, navId, threadReactions, rowForTarget, resumeAt, listRef);
  reactionSeenRef.current = reactionNavigation.markRowsSeen;
  /** Header "Mark all as read": advance the open chat's marker to its newest message and clear its reply/reaction queues. */
  const markAllRead = () => {
    if (!active || burnPeer) return;
    replyNavigation.clearAll(); reactionNavigation.clearAll();
    const newest = thread.reduce((t, m) => Math.max(t, m.time), 0);
    if (readMarks && newest > (readMarks[active] ?? 0)) { const next = { ...readMarks, [active]: newest }; saveReadMarks(account, next); setReadMarks(next); }
  };
  // Reports addressed to me in the open room, matched to their message row by author + pre-edit digest.
  const reportedRows = useMemo(() => {
    if (!activeInvite || activeInvite.status !== 'joined') return [] as { report: string; key: string }[];
    const rows = new Map<string, string>();
    for (const [k, t] of edited.targets) { const m = editableConversations.find(x => x.key === k); if (m && m.igroup === activeInvite.invite.id) rows.set(`${m.from}:${t}`, k); }
    const shown = new Set(thread.map(m => m.key));
    return collectReports(allGroupEvents, invites, moderation, account).filter(r => r.id === activeInvite.invite.id)
      .flatMap(r => { const key = rows.get(`${r.author}:${r.target}`); return key && shown.has(key) ? [{ report: reportKey(r), key }] : []; });
  }, [activeInvite, edited.targets, editableConversations, thread, allGroupEvents, invites, moderation, account]);
  const pendingReports = reportedRows.filter(r => !seenReports.includes(r.report));
  const jumpToReport = () => {
    const next = pendingReports[0];
    if (!next) return;
    const node = findCryptMessageNode(listRef.current, next.key);
    if (!node) return;
    const viewed = pendingReports.filter(r => r.key === next.key).map(r => r.report);
    const keys = [...new Set([...seenReports, ...viewed])];
    saveSeenReports(account, keys); setSeenReports(keys); setReportFocus(next.key);
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  // Remember where the page itself was so switching chats never moves the outer page.
  const pageY = useRef(typeof window === 'undefined' ? 0 : window.scrollY);
  useEffect(() => {
    const onScroll = () => { pageY.current = window.scrollY; };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useLayoutEffect(() => {
    const switched = lastActive.current !== active;
    lastActive.current = active;
    const keepY = pageY.current;
    const pin = () => { if (Math.abs(window.scrollY - keepY) > 1) window.scrollTo({ top: keepY, behavior: 'auto' }); };
    // Follow new messages only when the reader is already at the bottom; never yank them out of history.
    // Scroll only the message list itself so the outer page never jumps.
    if (switched || nearBottom.current) {
      const el = listRef.current;
      if (el) {
        const marker = switched ? newMarkerRef.current : null;
        if (marker) {
          // Re-opening a chat lands on the first unread message (just under the divider), not the bottom.
          const top = el.scrollTop + marker.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
          if (typeof el.scrollTo === 'function') el.scrollTo({ top, behavior: 'auto' });
          else el.scrollTop = top;
          // Stay anchored at the divider while older/newer history keeps loading in the background.
          nearBottom.current = false;
        } else {
          const top = el.scrollHeight;
          if (typeof el.scrollTo === 'function') el.scrollTo({ top, behavior: switched ? 'auto' : 'smooth' });
          else el.scrollTop = top;
        }
      }
    }
    if (!switched || typeof window.requestAnimationFrame !== 'function') return;
    pin();
    // Late layout (images, avatars) can still nudge the page right after the switch; hold it for a few frames.
    let frames = 0; let raf = 0;
    const hold = () => { pin(); if (++frames < 10) raf = window.requestAnimationFrame(hold); };
    raf = window.requestAnimationFrame(hold);
    return () => window.cancelAnimationFrame(raf);
  }, [thread.length, active]);

  const makeKey = () => {
    if (!canLock) { toast({ title: 'Anchor needed', description: ANCHOR_REQUIRED, variant: 'destructive' }); return; }
    if (key && !confirm('Replace your existing key? Messages encrypted with the old key can no longer be read unless you kept its file.')) return;
    setSettingUpProfile(true); setEditingAvatar(true);
  };

  const completeProfile = async (avatar: CryptAvatar, displayName?: string, bio?: string) => {
    setEditingAvatar(false);
    if (settingUpProfile) {
      setPendingProfile({ avatar, displayName, bio }); setCreationAgreed(true); setSettingUpProfile(false);
      return;
    }
    if (!key || !lockedFile) return;
    const updated = { ...key, avatar, displayName, bio };
    saveKey(updated); setKey(updated);
    // Profile fields sit outside the seal, so a locked backup refreshes without a new signature.
    const lockedNow = withProfile(lockedFile, updated);
    saveLockedEnvelope(lockedNow); setLockedFile(lockedNow);
    try {
      if (!vault || !(await vaultWritable(vault, true))) throw new Error('Folder access unavailable');
      await replaceWithLocked(vault, lockedNow, updated);
      await writeOwnPublicKey(vault, toPublicFile(updated)).catch(() => {});
      toast({ title: 'Profile and private backup updated', description: 'Share your updated public key file so friends see your name, quote and avatar.' });
    } catch {
      download(privateKeyName(account), lockedNow);
      toast({ title: 'Profile saved; refreshed backup downloaded', description: 'The existing disk file was not replaced. Keep this refreshed file safe; share only your public key.' });
    }
    setSharingProfile(true);
  };

  /** Sends your current name/avatar to every friend and group member, one batch at a time. */
  const sendProfileNote = async (to: string[]) => {
    if (!key) return false;
    setBusy(true);
    let sent = 0, total = 0;
    try {
      const batches = buildProfileNoteBatches(key, to, contacts, [permission]);
      total = batches.length;
      for (let i = 0; i < batches.length; i++) {
        const notices = rotationNotices(to.slice(i * PROFILE_RECIPIENTS_PER_TX, (i + 1) * PROFILE_RECIPIENTS_PER_TX));
        const r = await executeTransaction([...notices.actions, ...batches[i]], { successTitle: total > 1 ? `Profile update ${i + 1} of ${total} sent` : 'Profile update sent' });
        if (!r.success) break;
        noteAnnounced(notices.list);
        sent++;
      }
    } catch (e) { toast({ title: 'Could not send profile update', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
    if (sent && sent < total) toast({ title: 'Profile update partly sent', description: `${sent} of ${total} transactions went through. You can send it again.`, variant: 'destructive' });
    return sent > 0 && sent === total;
  };

  const finishPaidSetup = async (txId: string, profile: Parameters<typeof generateKey>[1]) => {
    savePendingSetup(account, txId);
    const created = { ...generateKey(account, profile), pqc: newPqcMaterial() };
    setKey(created); setLockedFile(null); setPendingProfile(null); setCreationAgreed(true); setAgreed(true);
    const file = await setupGuide.seal(created, staged => {
      if (!alive.current) throw new Error('Return to the original account to finish setup.');
      savePendingSetup(account, txId, staged);
    });
    if (!alive.current) return;
    saveLockedEnvelope(file); saveKey(created); setLockedFile(file); setBackupKey(file); clearPendingSetup(account);
  };

  const recoverPaidSetup = async (txId: string, profile: Parameters<typeof generateKey>[1] = {}) => {
    if (busy || creatingKey.current || !canLock || candidateKey || lockedFile || loadLockedEnvelope(account) || loadPendingSetup(account)?.file) return;
    creatingKey.current = true; setBusy(true);
    try {
      await checkCreationPayment(account, txId);
      if (!alive.current) return;
      await finishPaidSetup(txId, profile);
    } catch (e) {
      toast({ title: 'Setup could not be completed', description: (e as Error).message, variant: 'destructive' });
    } finally { creatingKey.current = false; setBusy(false); }
  };

  const payAndCreateKey = async () => {
    if (!pendingProfile || !creationAgreed || creatingKey.current || !canLock) return;
    creatingKey.current = true; setBusy(true);
    try {
      // Anchor can broadcast even when its browser return channel hangs. Check
      // again at the last possible moment so a retry cannot charge twice.
      let recentTxId: string | null;
      try { recentTxId = await findRecentCreationPayment(account); }
      catch {
        toast({ title: 'Payment not requested', description: 'Recent payments could not be checked. No new payment was sent to Anchor. Check your connection and retry.', variant: 'destructive' });
        return;
      }
      if (!alive.current) return;
      if (recentTxId) {
        await finishPaidSetup(recentTxId, pendingProfile);
        toast({ title: 'Recent payment recovered', description: 'Your existing payment was used. No second key-creation fee was charged.' });
        return;
      }
      const result = await executeTransaction(buildCreateKeyActions(account, [permission]), { successTitle: 'Key creation fee paid' });
      if (!result.success || !result.txId) {
        if (result.success) toast({ title: 'Payment could not be confirmed', description: 'No new key was created. Check your wallet transaction before retrying.', variant: 'destructive' });
        return;
      }
      if (!alive.current) return;
      await finishPaidSetup(result.txId, pendingProfile);
    } catch (e) {
      toast({ title: 'Could not create key', description: (e as Error).message, variant: 'destructive' });
    } finally { creatingKey.current = false; setBusy(false); }
  };

  /** Saves your public key into cheesecrypt/my private key/ (beside your private key); downloads if no folder access. */
  const sharePublicKey = async () => {
    if (!key) return;
    const file = toPublicFile(key);
    try {
      let root = vault;
      if (!root || !(await vaultWritable(root, true))) {
        if (!vaultSupported()) { download(friendKeyName(account), file); return; }
        root = await pickVault(); setVault(root); rememberVault(account, root).catch(() => {});
      }
      await writeOwnPublicKey(root, file);
      toast({ title: 'Public key saved', description: `In ${VAULT_DIR}/${PRIVATE_DIR} beside your private key. Share only the -public.json file.` });
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return;
      download(friendKeyName(account), file);
      toast({ title: 'Public key downloaded', description: 'Folder access was unavailable, so the file went to your Downloads.' });
    }
  };

  const backupDownloaded = () => {
    if (!backupKey) return;
    download(privateKeyName(account), backupKey);
    setBackupKey(null);
    setShowSharePrompt(true);
    toast({ title: 'Messaging key created', description: 'A private backup file was downloaded. Keep it safe and never share it.' });
  };

  const backupSaved = (root: DirHandle) => {
    setBackupKey(null); setVault(root);
    setShowSharePrompt(true);
    rememberVault(account, root).catch(() => {});
    toast({ title: 'Key saved', description: `Saved in ${VAULT_DIR}/${PRIVATE_DIR}. Never share this file.` });
  };

  const saveFriend = async (name: string, ask: boolean) => {
    if (!ask) { queueFriendBackup(name); return; }
    const pub = contacts[name] ?? loadContacts(account)[name];
    if (!pub) return;
    const file: PublicKeyFile = { type: 'gpk-msg-pubkey', version: 1, account: name, publicKey: pub, ...(loadContactAvatars(account)[name] ? { avatar: loadContactAvatars(account)[name] } : {}), ...(loadCryptNames(account)[name] ? { displayName: loadCryptNames(account)[name] } : {}) };
    try {
      let root = vault;
      if (!root || !(await vaultWritable(root, ask))) {
        if (!ask) return;
        if (!vaultSupported()) { download(friendKeyName(name), file); return; }
        root = await pickVault(); setVault(root); rememberVault(account, root).catch(() => {});
      }
      await writeFriendKey(root, file, ask);
      toast({ title: `Saved ${name}'s key`, description: `In ${VAULT_DIR}/${FRIENDS_DIR}` });
    } catch (e) {
      if (!ask || (e as DOMException)?.name === 'AbortError') return;
      if (e instanceof VaultFileExistsError) toast({ title: `${name}'s key is already in ${FRIENDS_DIR}`, description: 'The existing file was left untouched.' });
      else toast({ title: 'Could not save to the friends folder', variant: 'destructive' });
    }
  };

  const addContact = async () => {
    const name = newContact.trim().toLowerCase();
    if (!ACCOUNT_RE.test(name) || name === account) { toast({ title: 'Enter a valid WAX account', variant: 'destructive' }); return; }
    setBusy(true);
    try {
      const pub = await lookupPublishedKey(name);
      if (!pub) { toast({ title: `${name} has not published a key`, description: 'Ask them for their public key file and import it here.' }); return; }
      saveContact(account, name, pub); setContacts(loadContacts(account)); setRemovedContacts(loadRemovedContacts(account)); setActive(name); setNewContact(''); saveFriend(name, false);
      setAddingFriend(false);
      toast({ title: `Found ${name}'s key` });
    } catch { toast({ title: 'Key lookup failed', variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const changeGroupVisibility = (id: string, hidden: boolean) => {
    setGroupHidden(account, id, hidden);
    setHiddenGroups(loadHiddenGroups(account));
    if (hidden && active === `group:${id}`) { setActive(null); setText(''); }
  };
  const groupRow = (g: CryptGroup, hidden: boolean) => <li key={g.id} className="group flex items-center gap-1">
    <Button variant="ghost" onClick={() => setActive(`group:${g.id}`)} className={cn('flex-1 min-w-0 h-auto justify-start text-left px-3 py-2', active === `group:${g.id}` && 'bg-cheese/15 text-cheese')}>
      <span className="min-w-0"><span className="block text-sm">Group · {g.members.length} people</span>
        <span className="block text-[10px] text-muted-foreground whitespace-normal break-words">{g.members.filter(m => m !== account).map(nameFor).join(', ')}</span></span>
      {badge(`group:${g.id}`)}
    </Button>
    <Button variant="ghost" size="icon" aria-label={`${hidden ? 'Restore' : 'Hide'} group ${g.id}`} title={`${hidden ? 'Restore' : 'Hide'} group`}
      className="h-7 w-7 shrink-0 text-muted-foreground hover:text-cheese opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity"
      onClick={() => changeGroupVisibility(g.id, !hidden)}>{hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}</Button>
  </li>;

  /** Declined invites, and unanswered invites from accounts you've since blocked, never show. */
  const inviteShown = (v: InviteGroupView) => v.status !== 'declined' && !departedRoom(v, account, moderation[v.invite.id]) && !(v.status === 'invited' && blocked.includes(v.invite.creator));
  /** Unanswered friend requests across every visible group, deduplicated: shown on the Friends heading. */
  const friendRequestCount = useMemo(() => countFriendRequests(inviteViews.filter(v => !departedRoom(v, account, moderation[v.invite.id])), contacts, blocked, friendDeclines),
    [inviteViews, contacts, blocked, friendDeclines, account, moderation]);
  const inviteRow = (v: InviteGroupView, hidden: boolean) => {
    const id = v.invite.id;
    const requests = v.friendRequests.filter(a => !contacts[a] && !blocked.includes(a) && !friendDeclines.includes(`${id}:${a}`)).length;
    return <li key={id} className="group flex items-center gap-1">
      <Button variant="ghost" onClick={() => setActive(`group:${id}`)} className={cn('flex-1 min-w-0 h-auto justify-start gap-2 text-left px-3 py-2', active === `group:${id}` && 'bg-cheese/15 text-cheese')}>
        {v.avatar ? <PixelAvatar account={id} avatar={v.avatar} className="h-12 w-12 shrink-0" /> : <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center text-2xl">👥</span>}
        <span className="min-w-0"><span className="block text-sm break-words whitespace-normal">{v.name}</span>
          <span className="block text-[10px] text-muted-foreground whitespace-normal break-words">
            {v.status === 'invited' ? `✉️ Invited by ${nameFor(v.invite.creator)}` : `${v.joined.length} of ${v.invite.members.length} joined`}
            {rotateDue[id] && ' · 🔑 Room key change needed'}
            {requests > 0 && ` · 🤝 ${requests} friend request${requests > 1 ? 's' : ''}`}
          </span></span>
        {badge(`group:${id}`)}
      </Button>
      <Button variant="ghost" size="icon" aria-label={`${hidden ? 'Restore' : 'Hide'} group ${id}`} title={`${hidden ? 'Restore' : 'Hide'} group`}
        className="h-7 w-7 shrink-0 text-muted-foreground hover:text-cheese opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity"
        onClick={() => changeGroupVisibility(id, !hidden)}>{hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}</Button>
    </li>;
  };

  const blockAccount = (name: string) => {
    try {
      const next = addBlocked(blocked, name, account);
      saveBlocked(account, next); setBlockedState(next);
      const n = name.trim().toLowerCase();
      if (active === n) { setActive(null); setText(''); }
      toast({ title: `${n} blocked`, description: 'Their messages are hidden on this device. Nothing changes on-chain.' });
    } catch (e) { toast({ title: (e as Error).message, variant: 'destructive' }); }
  };
  const acceptRequest = (from: string) => {
    const request = messageRequests.find(r => r.from === from);
    if (!request || blocked.includes(from)) return;
    request.messages.forEach(m => acceptedRequestMessages.current.add(m.key));
    saveContact(account, from, request.publicKey);
    queueFriendBackup(from);
    setContacts(loadContacts(account)); setRemovedContacts(loadRemovedContacts(account));
    setActive(from); setText('');
    toast({ title: `${from} added as a friend` });
  };
  const dismissRequest = (from: string) => {
    const request = messageRequests.find(r => r.from === from);
    if (request) setRequestDeclines(declineRequest(account, from, request.time));
  };
  const unblockAccount = (name: string) => {
    const next = removeBlocked(blocked, name);
    saveBlocked(account, next); setBlockedState(next);
    toast({ title: `${name} unblocked` });
  };

  /** Right-click friend shortcut on another member's room message. */
  const friendAction = (m: Pick<ConversationEntry, 'from'>) => {
    if (m.from === account || (!activeInvite && !activeGroup) || blocked.includes(m.from)) return undefined;
    if (contacts[m.from]) return { isFriend: true, onRemove: () => { if (window.confirm(`Remove ${nameFor(m.from)} from your friends? Chat history and rooms are kept.`)) removeFriend(m.from); } };
    if (!activeInvite || activeInvite.status !== 'joined' || !activeInvite.invite.members.some(x => x.account === m.from)) return undefined;
    const id = activeInvite.invite.id;
    if (activeInvite.friendRequests.includes(m.from) && !friendDeclines.includes(`${id}:${m.from}`)) return { isFriend: false, onAdd: () => setPendingNotice({ kind: 'friend-ok', id, to: m.from }) };
    if (!friendRequestResendable(activeInvite.requestedAt?.[m.from], Date.now())) return { isFriend: false, pendingLabel: 'Friend request sent' };
    return { isFriend: false, onAdd: () => setPendingNotice({ kind: 'friend', id, to: m.from }) };
  };
  const removeFriend = (name: string) => {
    removeContact(account, name);
    friendBackup.forget(name);
    setContacts(loadContacts(account)); setRemovedContacts(loadRemovedContacts(account));
    setAvatars(loadContactAvatars(account)); setNames(loadCryptNames(account)); setNicknames(loadCryptNames(account, 'nicknames')); setBios(loadCryptBios(account));
    if (active === name) { setActive(null); setText(''); }
    if (editingFriend === name) setEditingFriend(null);
    toast({ title: 'Friend removed', description: 'Saved public key, name, nickname and avatar cleared from this browser. Messages and downloaded files are unchanged.' });
  };

  /** Seals the current key to this Anchor wallet (two free signatures, never broadcast) and replaces the plain backup. */
  const lockKey = async () => {
    if (!candidateKey || busy) return;
    if (!canLock) { toast({ title: 'Anchor needed', description: ANCHOR_REQUIRED, variant: 'destructive' }); return; }
    setBusy(true);
    try {
      const receipt = loadPendingSetup(account)?.txId;
      const file = receipt
        ? await setupGuide.seal(candidateKey, staged => savePendingSetup(account, receipt, staged))
        : await sealKey(signer, candidateKey, account);
      if (!alive.current) return;
      saveLockedEnvelope(file); saveKey(candidateKey); setLockedFile(file);
      clearPendingSetup(account);
      if (receipt) { setBackupKey(file); return; }
      try {
        if (!vault || !(await vaultWritable(vault, true))) throw new Error('Folder access unavailable');
        await replaceWithLocked(vault, file, candidateKey);
        toast({ title: 'Key locked to your wallet', description: `Your ${VAULT_DIR} backup is now locked. Delete any other copies of the old unlocked file.` });
      } catch {
        download(privateKeyName(account), file);
        toast({ title: 'Locked key downloaded', description: 'Replace your old key file with it and delete the old unlocked copy.' });
      }
    } catch (e) {
      toast({ title: 'Key not locked', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  const onFile = async (f: File) => {
    try {
      const json = await readKeyFileJson(f);
      if (!alive.current) return;
      const lockedIn = parseKeyFile(json) ? null : parseLockedKeyFile(json);
      if (lockedIn) {
        if (lockedIn.account !== account) { toast({ title: `That private key is locked to ${lockedIn.account}`, variant: 'destructive' }); return; }
        try { await unlockFile(lockedIn); toast({ title: 'Your messaging key was unlocked' }); }
        catch (e) { toast({ title: 'Could not unlock your key', description: (e as Error).message, variant: 'destructive' }); }
        return;
      }
      const parsed = parseKeyFile(json);
      if (!parsed) throw new Error();
      if (parsed.type === 'gpk-msg-key') {
        if (parsed.account !== account) { toast({ title: `That private key belongs to ${parsed.account}`, variant: 'destructive' }); return; }
        setKey(parsed); setLockedFile(null);
        toast({ title: 'Lock your existing key to continue', description: 'No payment is needed. Your original key, friends and rooms are kept.' });
      } else {
        if (parsed.account === account) { toast({ title: 'That is your own public key' }); return; }
        saveContact(account, parsed.account, parsed.publicKey, parsed.avatar, parsed.displayName ?? '', parsed.bio ?? ''); setContacts(loadContacts(account)); setRemovedContacts(loadRemovedContacts(account)); setAvatars(loadContactAvatars(account)); setNames(loadCryptNames(account)); setBios(loadCryptBios(account)); setActive(parsed.account); saveFriend(parsed.account, false);
        toast({ title: `Added ${parsed.account}` });
      }
    } catch { toast({ title: 'Not a messaging key file', variant: 'destructive' }); }
  };

  const publish = async () => {
    if (!key || busy) return false;
    if (!publishAgreed) { toast({ title: 'Please agree to the Terms of Use first', variant: 'destructive' }); return false; }
    setBusy(true);
    try { const result = await executeTransaction(buildPublishKeyActions(account, key.publicKey, [permission]), { successTitle: 'Public key published' }); return result.success; }
    finally { setBusy(false); }
  };

  const send = async (confirmedTip?: Tip, confirmedRain?: Rain) => {
    if (!key || !active || missingKeys.length || !agreed || !text.trim() || tooLong) return;
    if (activeInvite && (activeInvite.status !== 'joined' || restrictedAt(activeModeration, account, Date.now()))) return;
    if (shieldBlocked) { toast({ title: 'This room requires Quantum Shield', description: 'You can send once the shielded room key reaches you.', variant: 'destructive' }); return; }
    if (isRainCommand(text)) {
      if (editingMessage || replyingTo || burnPeer || (!activeInvite && !activeGroup)) { toast({ title: 'Rain is for rooms and groups', description: 'Send /rain as a new room message, not a reply or edit.', variant: 'destructive' }); return; }
      if (!confirmedRain) {
        setBusy(true);
        const scope = rainScope.current;
        try {
          const request = parseRainCommand(text);
          const eligible = new Set(currentRecipients.filter(a => !blocked.includes(a) && !restrictedAt(activeModeration, a, Date.now()) && activeModeration?.bans[a] === undefined));
          const accounts = await findRainRecipients({ account, maximum: privacyMode === 'maximum', spots: request.spots, eligible,
            seed: mergeMemos(visibleMemos, nullStream), cancelled: () => !alive.current || rainScope.current !== scope,
            decode: rows => {
              const decodedHistory = decodeConversations(rows.filter(m => !blocked.includes(m.from)), key, contacts, Date.now(), scoped, previousKeys);
              const historyEvents: Cg2Event[] = decodedHistory.flatMap(c => c.control && c.usedKey ? [{ key: c.key, txId: c.txId, time: c.time, from: c.from, to: c.to, control: c.control, usedKey: c.usedKey }] : []);
              const events = [...new Map([...allGroupEvents, ...historyEvents].map(e => [e.key, e])).values()];
              const historyPolicy = deriveModeration(events, invites, account, roomPins);
              const historicalKeys = [...roomKeyList, ...collectRoomKeys(events, invites, account), ...ownedRoomKeys(events, invites, account)];
              const entries = [...decodedHistory, ...decodeRoomStream(rows.filter(m => !blocked.includes(m.from)), historicalKeys, invites, account)]
                .filter(inThread).filter(c => !c.igroup || !!eventFromMember({ key: c.key, txId: c.txId, time: c.time, from: c.from, to: c.to, control: { kind: 'joined', id: c.igroup }, usedKey: c.usedKey }, invites, account))
                .filter(c => !activeInvite || historyPolicy[activeInvite.invite.id]?.bans[c.from] === undefined && !restrictedAt(historyPolicy[activeInvite.invite.id], c.from, Date.now()));
              const originals = moderateMessages(entries, historyPolicy);
              return applyCollapses(applyEdits(originals).messages, collapsedKeys(originals, historyPolicy)).map(m => ({ ...m, text: parseReply(m.text)?.body ?? m.text }));
            } });
          if (rainScope.current !== scope) return;
          const rain = makeRain(request, accounts);
          setPendingRain({ rain, chat: active, draft: text, requested: request.spots });
        } catch (e) { if (rainScope.current === scope) toast({ title: 'Rain not ready', description: (e as Error).message, variant: 'destructive' }); }
        finally { setBusy(false); }
        return;
      }
      if (confirmedRain.recipients.some(r => !currentRecipients.includes(r.account) || blocked.includes(r.account) || restrictedAt(activeModeration, r.account, Date.now()) || activeModeration?.bans[r.account] !== undefined)) { toast({ title: 'Room membership changed', description: 'Please preview the rain again.', variant: 'destructive' }); return; }
    }
    if (tipCommand) {
      if (editingMessage) { toast({ title: 'Tips cannot be sent as an edit', variant: 'destructive' }); return; }
      if (tipCommand.ok === false) { toast({ title: 'Invalid tip', description: tipCommand.error, variant: 'destructive' }); return; }
      if (!replyingTo) { toast({ title: 'Reply to a message to tip its author', description: 'Right-click a message → Reply, then type /tip 100 cheese great work!', variant: 'destructive' }); return; }
      if (replyingTo.author === account) { toast({ title: "You can't tip yourself", variant: 'destructive' }); return; }
      if (burnPeer) { toast({ title: 'Tips are off in an Ephemeral (Burner) Chat', description: 'A tip is a public wallet-to-wallet payment that stays on chain and would show who this chat is with.', variant: 'destructive' }); return; }
      if (stealthHere) { toast({ title: 'Tips are off in a stealth chat', description: 'A tip is a public wallet-to-wallet payment and would show who this chat is with. Turn off stealth delivery for this chat first if you want to tip.', variant: 'destructive' }); return; }
      if (!confirmedTip) {
        const tip = { recipient: replyingTo.author, amount: tipCommand.amount, note: tipCommand.note };
        setPendingTip({ tip, balance: null });
        void cryptTokenBalance(account, 'cheeseburger', 'CHEESE').then(b => setPendingTip(p => p && p.tip === tip ? { ...p, balance: b } : p));
        return;
      }
    }
    if (editingMessage && !canEdit(editingMessage, account)) { toast({ title: 'The 24-hour editing window has ended', variant: 'destructive' }); return; }
    if (burnPeer && !burnerKey) { toast({ title: 'This Ephemeral (Burner) Chat has ended', description: 'Nothing more can be sent or changed in it.', variant: 'destructive' }); return; }
    setBusy(true);
    try {
      const messageOut = confirmedRain ? encodeRain(confirmedRain) : outgoing;
      const roomKey = activeInvite ? roomKeysNow[activeInvite.invite.id] : undefined;
      // An ephemeral thread carries nothing but its own text: no key-change notice rides along.
      const notices = activeInvite || burnPeer ? { list: [], parts: 0, actions: [] } : rotationNotices(recipients, stealthHere);
      const messageActions = (content: string) => roomKey ? buildSendMessageActions(account, ROOM_STREAM_TO, sealRoomSend(roomKey, content), [permission], hasNft)
        : activeInvite ? buildCg2Actions(key, recipients, inviteKeys, encodeGroupText(activeInvite.invite.id, content), [permission], hasNft)
        : activeGroup ? buildGroupMessageActions(key, activeGroup, content, contacts, [permission], hasNft)
        : buildSendMessageActions(account, directTo, sealDirectSend(key, burnPeer ?? active, content, notices.parts), [permission], hasNft);
      let actions = messageActions(messageOut);
      // Tips stay wallet-to-wallet; only the encrypted card and its message fee go through crypt.cheese.
      actions.unshift(...notices.actions);
      if (confirmedTip) actions.unshift(buildTipTransfer(account, confirmedTip, [permission]));
      if (confirmedRain) {
        // One signature, atomic order: encrypted command → direct payments → encrypted receipt.
        // Route each message separately to preserve its part cap and shared fee; rain funds never enter the router.
        const commandActions = messageActions(text.trim());
        actions = [...(CRYPT_ROUTER_ENABLED ? routeCryptActions(commandActions) : commandActions),
          ...buildRainTransfers(account, confirmedRain, [permission]),
          ...(CRYPT_ROUTER_ENABLED ? routeCryptActions(actions) : actions)] as typeof actions;
        const scope = rainScope.current;
        const budgets = new Map<string, { contract: string; symbol: string; precision: number; units: bigint }>();
        for (const a of actions as any[]) if (a.name === 'transfer' && a.data.from === account) {
          const [value, symbol] = a.data.quantity.split(' ');
          const token = Object.values(RAIN_TOKENS).find(t => t.contract === a.account && t.symbol === symbol);
          if (!token) throw new Error('Unsupported rain payment.');
          const k = `${a.account}:${symbol}`, previous = budgets.get(k);
          budgets.set(k, { ...token, units: (previous?.units ?? 0n) + amountUnits(value, token.precision) });
        }
        for (const b of budgets.values()) {
          const balances = await cryptChainPost<string[]>('/v1/chain/get_currency_balance', { account, code: b.contract, symbol: b.symbol });
          if (!Array.isArray(balances)) throw new Error('Could not verify your balance. No rain was sent.');
          const asset = balances.find(x => typeof x === 'string' && x.endsWith(` ${b.symbol}`));
          const balanceText = asset?.split(' ')[0];
          const available = balanceText && !/^0(?:\.0+)?$/.test(balanceText) ? amountUnits(balanceText, b.precision) : 0n;
          if (available < b.units) throw new Error(`Not enough ${b.symbol} for the rain and message fee.`);
        }
        if (scope !== rainScope.current) throw new Error('Chat changed. No rain was sent.');
      }
      // Success is shown by the message appearing in the chat; only a failure gets a popup.
      const r = await executeTransaction(actions, { showSuccessToast: false, showErrorToast: false }, burnPeer || confirmedRain ? BURNER_PAID : undefined);
      if (r.success && r.txId) noteAnnounced(notices.list);
      if (r.success && r.txId) { setText(''); setReplyingTo(null); if (!editingMessage) nearBottom.current = true; setEditingMessage(null); [2000, 5000, 10000].forEach(ms => setTimeout(poll, ms)); }
      else setSendDeclined(r.error?.message ?? 'The transaction could not be confirmed.');
    } catch (e) { setSendDeclined((e as Error).message); }
    finally { setBusy(false); }
  };

  /** A reaction is a tiny encrypted message to the same recipients; tapping your own pill removes it. */
  const sendReaction = async (m: ConversationEntry, emoji: ReactionEmoji) => {
    if (!key || !active || missingKeys.length || busy) return;
    if (!reactionOpen(threadReactions, account, targetRef(m.from, m.time))) { toast({ title: 'Reactions can only be changed or removed within 24 hours of placing them', variant: 'destructive' }); return; }
    if (!agreed) { toast({ title: 'Tick the Terms of Use box below the chat first', variant: 'destructive' }); return; }
    if (activeInvite && (activeInvite.status !== 'joined' || restrictedAt(activeModeration, account, Date.now()))) return;
    if (shieldBlocked) { toast({ title: 'This room requires Quantum Shield', description: 'You can react once the shielded room key reaches you.', variant: 'destructive' }); return; }
    // A reaction in an ephemeral thread is sealed with its session key, so it goes when the thread goes.
    if (burnPeer && !burnerKey) { toast({ title: 'This Ephemeral (Burner) Chat has ended', variant: 'destructive' }); return; }
    const mine = !!pillsByTarget.get(targetRef(m.from, m.time))?.some(p => p.emoji === emoji && p.mine);
    const line = encodeReaction({ add: !mine, author: m.from, time: m.time, emoji, replace: true });
    setBusy(true);
    try {
      const roomKey = activeInvite ? roomKeysNow[activeInvite.invite.id] : undefined;
      const actions = roomKey ? buildSendMessageActions(account, ROOM_STREAM_TO, sealRoomText(roomKey, account, line), [permission], false)
        : activeInvite ? buildCg2Actions(key, recipients, inviteKeys, encodeGroupText(activeInvite.invite.id, line), [permission], false)
        : activeGroup ? buildGroupMessageActions(key, activeGroup, line, contacts, [permission], false)
        : buildSendMessageActions(account, directTo, splitMessage(line).map(p => burnPeer && burnerKey ? sealBurnerMemo(p, burnerKey) : encryptDirectMemo(p, contacts[active], key.secretKey)), [permission], false);
      const notices = activeInvite || burnPeer ? { list: [], actions: [] } : rotationNotices(recipients, stealthHere);
      actions.unshift(...notices.actions);
      const r = await executeTransaction(actions, { showSuccessToast: false, showErrorToast: false }, burnPeer ? BURNER_PAID : undefined);
      if (r.success && r.txId) noteAnnounced(notices.list);
      if (r.success && r.txId) [2000, 5000, 10000].forEach(ms => setTimeout(poll, ms));
      else setSendDeclined(r.error?.message ?? 'The transaction could not be confirmed.');
    } catch (e) { setSendDeclined((e as Error).message); }
    finally { setBusy(false); }
  };

  // ---- invite groups (CG2): every notice is an ordinary paid encrypted message ----
  const sendCg2 = async (to: string[], keys: Record<string, string>, payload: string, successTitle: string) => {
    if (!key) return false;
    setBusy(true);
    try {
      const r = await executeTransaction(buildCg2Actions(key, to, keys, payload, [permission]), { successTitle });
      if (r.success) [2000, 5000, 10000].forEach(ms => setTimeout(poll, ms));
      return r.success;
    } catch (e) { toast({ title: 'Could not send', description: (e as Error).message, variant: 'destructive' }); return false; }
    finally { setBusy(false); }
  };
  const cg2Cost = (payload: string, recipientCount: number) => groupMessageCost(partCount(payload), recipientCount);
  const pinPlan = (pin: RoomPin) => {
    const v = viewById(pin.id), state = moderation[pin.id];
    if (!v || v.status !== 'joined' || !canPinMessage(state, v.invite, account, Date.now())) return null;
    const latest = latestPins(roomPins[pin.id] ?? []).find(p => p.author === pin.author && p.target === pin.target);
    if (!!latest?.on !== pin.on) return null;
    const resolved = resolvePin(pin, edited.messages, edited.targets, state, true);
    if (!pin.on && !resolved.message) return null;
    const to = v.invite.members.map(m => m.account).filter(a => a !== account && state?.bans[a] === undefined && !v.left.includes(a));
    if (!to.length) return null;
    const payload = encodePin(pin.id, pin.author, pin.target, !pin.on, pin.messageTime);
    return { v, to, payload, cost: cg2Cost(payload, to.length) };
  };
  const confirmPin = async () => {
    if (!key || !pendingPin || busy) return false;
    const plan = pinPlan(pendingPin);
    if (!plan) { setPendingPin(null); toast({ title: 'Pin permissions or message changed', variant: 'destructive' }); return false; }
    setBusy(true);
    try {
      // Like moderation, controls remain authenticated pairwise even when text uses a shared room key.
      const r = await executeTransaction(buildCg2Actions(key, plan.to, keysOf(plan.v.invite), plan.payload, [permission]), { successTitle: pendingPin.on ? 'Message unpinned' : 'Message pinned' });
      if (!r.success || !r.txId) return false;
      setPendingPin(null); await refresh();
      return true;
    } catch { toast({ title: 'Pinned message update could not be confirmed', description: 'Check the chat before trying again.', variant: 'destructive' }); return false; }
    finally { setBusy(false); }
  };
  const draftInvite = (name: string, members: string[], avatar?: CryptAvatar, id = '0'.repeat(16), created = Date.now()): InviteGroup | null => key ? {
    id, name, creator: account, created, members: [{ account, publicKey: key.publicKey }, ...members.map(m => ({ account: m, publicKey: contacts[m] }))], ...(avatar ? { avatar } : {}),
  } : null;
  const createInviteGroup = async (name: string, members: string[], avatar?: CryptAvatar, info?: { topic: string; tags: string[] }) => {
    const invite = draftInvite(name, members, avatar, newInviteGroupId());
    if (!invite || invite.members.length > MAX_INVITE_MEMBERS) return false;
    let payload: string;
    try { payload = encodeInvite(invite); } catch (e) { toast({ title: (e as Error).message, variant: 'destructive' }); return false; }
    if (!(await sendCg2(members, contacts, payload, `Invites sent to ${members.length} friend${members.length > 1 ? 's' : ''}`))) return false;
    if (info && (info.topic || info.tags.length)) saveRoomInfo(account, invite.id, info);
    const next = { ...inviteStore, [invite.id]: invite };
    saveInvites(account, next); setInviteStore(next);
    setActive(`group:${invite.id}`); setCreatingGroup(false); setText('');
    return true;
  };
  const viewById = (id: string) => inviteViews.find(v => v.invite.id === id);
  /** Owner: turn on the shared room key, or rotate it (after someone leaves). Sent pairwise to current members. */
  const sendRoomKey = async (id: string, disable = false) => {
    const v = viewById(id);
    if (!key || busy || !v || !v.isCreator || v.status !== 'joined' || !listedIds.has(id)) return;
    const state = moderation[id];
    const to = v.invite.members.map(m => m.account).filter(a => a !== account && state?.bans[a] === undefined && !v.left.includes(a));
    if (!to.length) { toast({ title: 'Nobody else is in this room yet' }); return; }
    const current = roomKeysNow[id];
    if (disable && !current) return;
    const quantum = isQuantumRoom(id);
    if (quantum && disable) { toast({ title: 'This room requires Quantum Shield', description: 'Untick "Require Quantum Shield" in the room settings before turning the shared room key off.', variant: 'destructive' }); return; }
    setBusy(true);
    try {
      const epoch = latestRoomKeyEpoch(id, roomKeyList, roomKeyOffs) + 1;
      const payload = disable ? encodeRoomKeyOff(id, epoch) : encodeRoomKeyControl(id, epoch, newRoomKeyBytes());
      // A Quantum Shield room's key goes only to members with a shield link, never under ordinary encryption.
      const actions = quantum ? shieldedKeyActions(v.invite, v, {}, [], true) : buildCg2Actions(key, to, keysOf(v.invite), payload, [permission]);
      if (!actions.length) { toast({ title: 'No member has a Quantum Shield link with you yet', description: 'Members send their shield key from this room; you approve it from the notice above the chat.' }); return; }
      const r = await executeTransaction(actions,
        { successTitle: disable ? 'Shared room key turned off' : current ? 'Room key changed' : 'Shared room key turned on' });
      if (r.success && r.txId) await refresh();
    } catch (e) { toast({ title: 'Could not send the room key', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };
  /** Members who receive owner notices for a room: everyone still in it who is not removed. */
  const roomNoticeMembers = (v: InviteGroupView) => v.invite.members.map(m => m.account).filter(a => a !== account && moderation[v.invite.id]?.bans[a] === undefined && !v.left.includes(a));
  /**
   * Owner: make size padding the room default (or stop). A private notice to each member, never public; it
   * only sets the default, and each member's own choice in that room still wins on their device.
   */
  const sendRoomPad = async (id: string, on: boolean) => {
    const v = viewById(id);
    if (!key || busy || !v || !v.isCreator || v.status !== 'joined' || !roomKeysNow[id] || (roomPadDefaults[id] === true) === on) return;
    const to = roomNoticeMembers(v);
    if (!to.length) { toast({ title: 'Nobody else is in this room yet' }); return; }
    if (await sendCg2(to, keysOf(v.invite), encodeRoomPad(id, on), on ? 'Padding is now this room\'s default' : 'Padding is no longer this room\'s default')) await refresh();
  };
  /**
   * Room key copies for a Quantum Shield room, each sealed under that member's shield link (`extra` holds links
   * accepted in this same transaction). Reuses the current key for `newcomers` while it is shielded; otherwise
   * starts a fresh epoch for every linked member. Members without a link get no copy at all.
   */
  const shieldedKeyActions = (g: InviteGroup, v: InviteGroupView, extra: Record<string, MaskedKey>, newcomers: string[], forceNew = false, exclude: string[] = []) => {
    if (!key) return [];
    const id = g.id, current = roomKeysNow[id], state = moderation[id];
    const keyFor = (a: string) => extra[a] ?? memberShieldKey(g, a);
    const members = g.members.map(m => m.account).filter(a => a !== account && state?.bans[a] === undefined && !v.left.includes(a) && !exclude.includes(a));
    const reuse = !forceNew && !!current?.shielded;
    const to = [...new Set(reuse ? newcomers : [...members, ...newcomers])].filter(a => !!keyFor(a));
    if (!to.length) return [];
    const payload = reuse ? encodeRoomKeyControl(id, current.epoch, current.key) : encodeRoomKeyControl(id, latestRoomKeyEpoch(id, roomKeyList, roomKeyOffs) + 1, newRoomKeyBytes());
    return buildShieldedCg2Actions(key, to, keysOf(g), payload, [permission], keyFor);
  };
  /** How many shielded key copies shieldedKeyActions would send (for the price shown before confirming). */
  const shieldedKeyCopies = (g: InviteGroup, v: InviteGroupView, newcomers: string[], withLink: string[]) => {
    if (roomKeysNow[g.id]?.shielded) return newcomers.length;
    const state = moderation[g.id];
    const members = g.members.map(m => m.account).filter(a => a !== account && state?.bans[a] === undefined && !v.left.includes(a));
    return new Set([...members.filter(a => withLink.includes(a) || !!memberShieldKey(g, a)), ...newcomers]).size;
  };
  /** State of a join request to a room that requires Quantum Shield. */
  const joinShield = (r: JoinRequest): { quantum: boolean; ready?: 'link' | 'offer'; pair?: ShieldPair; blocked?: string } => {
    if (!isQuantumRoom(r.groupId)) return { quantum: false };
    const g = invites[r.groupId], mine = g ? memberKey(g, account) : undefined;
    if (!pq.upgraded || !mine) return { quantum: true, blocked: 'Upgrade your own key with Quantum Shield before admitting anyone to this room.' };
    const pair = { peer: r.from, theirPub: r.publicKey, myPub: mine };
    const st = pq.roomState(pair);
    if (st.on) return { quantum: true, ready: 'link', pair };
    if (st.incoming) return { quantum: true, ready: 'offer', pair };
    return { quantum: true, blocked: 'No Quantum Shield key came with this request, so it cannot be admitted. They need the free key upgrade, then a new request.' };
  };
  /** What still has to happen in the open Quantum Shield room, for the status bar and its one action. */
  const shieldPlan = (id: string) => {
    const v = viewById(id);
    if (!key || !v || v.status !== 'joined' || !isQuantumRoom(id)) return null;
    const g = v.invite, mine = memberKey(g, account), state = moderation[id];
    if (!mine) return null;
    const hasKey = !!roomKeysNow[id]?.shielded;
    if (!v.isCreator) {
      const ownerPub = memberKey(g, g.creator);
      if (!ownerPub) return null;
      const pair = { peer: g.creator, theirPub: ownerPub, myPub: mine };
      const st = pq.roomState(pair);
      return { role: 'member' as const, v, pair, view: { role: 'member', upgraded: pq.upgraded, linked: st.on, waitingOwner: !!st.outgoing, hasKey, cost: messageCost(pq.offerParts) } satisfies RoomShieldView };
    }
    const members = g.members.map(m => m.account).filter(a => a !== account && state?.bans[a] === undefined && !v.left.includes(a));
    const pairOf = (a: string): ShieldPair => ({ peer: a, theirPub: memberKey(g, a) as string, myPub: mine });
    const linked = members.filter(a => !!memberShieldKey(g, a));
    const waiting = members.filter(a => !linked.includes(a) && !!pq.roomState(pairOf(a)).incoming);
    // Each approval is about 12 message parts; two per transaction keeps it within what one signature can carry.
    const batch = waiting.slice(0, 2);
    const copies = batch.length || !hasKey ? shieldedKeyCopies(g, v, batch, batch) : 0;
    const cost = `${(batch.length * parseFloat(groupMessageCost(pq.acceptParts, 1)) + (copies ? parseFloat(groupMessageCost(1, copies)) : 0)).toFixed(4)} CHEESE`;
    return { role: 'owner' as const, v, batch, pairOf, view: { role: 'owner', upgraded: pq.upgraded, members: members.length, linked: linked.length, waiting: waiting.length, batch: batch.length, hasKey, cost } satisfies RoomShieldView };
  };
  const [pendingShield, setPendingShield] = useState<string | null>(null);
  const confirmShield = async () => {
    const plan = pendingShield ? shieldPlan(pendingShield) : null;
    if (!key || !plan || busy || !plan.view.upgraded) { setPendingShield(null); return false; }
    const g = plan.v.invite, sender = senderKey(key, memberKey(g, account));
    let actions: unknown[];
    try {
      if (plan.role === 'member') {
        if (plan.view.linked || plan.view.waitingOwner) { setPendingShield(null); return false; }
        const offer = pq.roomOfferText(plan.pair.theirPub, plan.pair.myPub);
        actions = buildSendMessageActions(sender.account, plan.pair.peer, splitMessage(offer).map(part => encryptMemo(part, plan.pair.theirPub, sender.secretKey)), [permission], false);
      } else {
        const extra: Record<string, MaskedKey> = {};
        actions = [];
        for (const a of plan.batch) {
          const pair = plan.pairOf(a), accept = pq.roomAccept(pair);
          extra[a] = accept.key;
          actions.push(...buildSendMessageActions(sender.account, a, splitMessage(accept.text).map(part => encryptMemo(part, pair.theirPub, sender.secretKey)), [permission], false));
        }
        actions.push(...shieldedKeyActions(g, plan.v, extra, plan.batch));
        if (!actions.length) { setPendingShield(null); return false; }
      }
    } catch (e) { toast({ title: 'Quantum Shield', description: (e as Error).message, variant: 'destructive' }); return false; }
    setBusy(true);
    try {
      const r = await executeTransaction(actions, { successTitle: plan.role === 'member' ? 'Shield key sent to the owner' : plan.batch.length ? 'Members shielded' : 'Shielded room key started' });
      if (!r.success || !r.txId) return false;
      setPendingShield(null); await refresh();
      return true;
    } catch (e) { toast({ title: 'Quantum Shield', description: (e as Error).message, variant: 'destructive' }); return false; }
    finally { setBusy(false); }
  };
  const keysOf = (g: InviteGroup) => Object.fromEntries(g.members.map(m => [m.account, m.publicKey]));
  /** Who a notice goes to and what it costs. */
  const noticePlan = (n: NonNullable<typeof pendingNotice>) => {
    const v = viewById(n.id);
    if (!v) return null;
    if (n.kind === 'joined' && (restrictedAt(moderation[n.id], account, Date.now()) || !v.invite.members.some(m => m.account === account) || v.status !== 'invited')) return null;
    const others = v.invite.members.map(m => m.account).filter(a => a !== account && moderation[n.id]?.bans[a] === undefined);
    if (n.kind === 'profile') {
      // My own name/picture to members currently in the group (not banned or blocked); muted/removed senders can't share.
      if (!key || v.status !== 'joined' || restrictedAt(moderation[n.id], account, Date.now())) return null;
      const payload = encodeSelfRoomProfile(n.id, { account, displayName: key.displayName, avatar: key.avatar });
      if (!payload) return null;
      const to = v.joined.filter(a => others.includes(a) && !blocked.includes(a));
      return { v, to, payload, cost: to.length ? cg2Cost(payload, to.length) : '0.0000 CHEESE' };
    }
    const to = n.kind === 'joined' ? others : n.kind === 'leave' ? v.joined.filter(a => a !== account) : n.to ? [n.to] : [];
    const payload = encodeNotice(n.kind, n.id);
    return { v, to, payload, cost: to.length ? cg2Cost(payload, to.length) : '0.0000 CHEESE' };
  };
  /** Opens a notice confirmation; explains instead when a profile share isn't possible. */
  const requestNotice = (n: NonNullable<typeof pendingNotice>) => {
    if (n.kind === 'joined' && !noticePlan(n)) {
      toast({ title: "You can't join right now", description: 'You may be muted, removed, or already joined.', variant: 'destructive' });
      return;
    }
    if (n.kind === 'profile' && !noticePlan(n)) {
      const muted = restrictedAt(moderation[n.id], account, Date.now());
      toast({ title: muted ? "You can't share right now" : 'Nothing to share yet', description: muted ? 'You are muted or removed from this group.' : 'Set a name or picture first: click your avatar in the sidebar.', variant: 'destructive' });
      return;
    }
    setPendingNotice(n);
  };
  const confirmNotice = async () => {
    if (!pendingNotice) return false;
    const plan = noticePlan(pendingNotice);
    if (!plan) return false;
    const { v, to, payload } = plan;
    const n = pendingNotice;
    if (n.kind === 'leave' && !to.length) { setDecisions(saveDecision(account, n.id, 'left')); setPendingNotice(null); return true; }
    if (n.kind === 'joined' && !to.length) { setDecisions(saveDecision(account, n.id, 'joined')); setActive(`group:${n.id}`); setPendingNotice(null); return true; }
    if (n.kind === 'profile' && !to.length) { setPendingNotice(null); return true; }
    const titles = { joined: `Joined ${v.name}`, leave: `Left ${v.name}`, friend: 'Friend request sent', 'friend-ok': 'Friend request accepted', profile: `Name and picture shared with ${v.name}` } as const;
    if (!(await sendCg2(to, keysOf(v.invite), payload, titles[n.kind]))) return false;
    if (n.kind === 'joined' || n.kind === 'leave') setDecisions(saveDecision(account, n.id, n.kind === 'joined' ? 'joined' : 'left'));
    if (n.kind === 'joined') setActive(`group:${n.id}`);
    if (n.kind === 'friend-ok' && n.to) {
      saveContact(account, n.to, keysOf(v.invite)[n.to]); setContacts(loadContacts(account)); setRemovedContacts(loadRemovedContacts(account));
      queueFriendBackup(n.to);
    }
    setPendingNotice(null);
    return true;
  };
  const declineInvite = (id: string, block: boolean) => {
    const v = viewById(id);
    setDecisions(saveDecision(account, id, 'declined'));
    if (active === `group:${id}`) { setActive(null); setText(''); }
    if (block && v) blockAccount(v.invite.creator);
    else toast({ title: 'Invite declined', description: 'Nothing was sent. The group is hidden on this device.' });
  };
  const confirmMeta = async () => {
    if (!editingInvite) return false;
    const v = viewById(editingInvite.id);
    if (!v) return false;
    let payload: string;
    try { payload = encodeMeta(v.invite.id, editingInvite.name, editingInvite.avatar); } catch (e) { toast({ title: (e as Error).message, variant: 'destructive' }); return false; }
    const to = v.invite.members.map(m => m.account).filter(a => a !== account && moderation[v.invite.id]?.bans[a] === undefined);
    if (!(await sendCg2(to, keysOf(v.invite), payload, 'Group updated'))) return false;
    return true;
  };

  // ---- public rooms ----
  const roomJoinCost = JOIN_REQUEST_COST;
  /** The key a join request to this listing is sent from (a rejoin uses the key the room still holds for me). */
  const joinSender = (l: RoomListing) => key ? senderKey(key, viewById(l.id)?.invite.members.find(m => m.account === account)?.publicKey) : null;
  /** A room that requires Quantum Shield also gets my shield key, unless I already have a link with its owner. */
  const joinNeedsOffer = (l: RoomListing) => { const sender = joinSender(l); return !!l.quantum && !!sender && !pq.roomKeyFor(l.publicKey, sender.publicKey); };
  const roomJoinCostFor = (l: RoomListing) => joinNeedsOffer(l) ? messageCost(1 + pq.offerParts) : roomJoinCost;
  const roomStatus = (l: RoomListing) => {
    if (l.creator === account) return 'own' as const;
    const found = viewById(l.id);
    const v = found?.invite.creator === l.creator && keysOf(found.invite)[l.creator] === l.publicKey ? found : undefined;
    // A removal is shown even if the listing key changed since: asking again would never lift it.
    if (found?.invite.creator === l.creator && moderation[l.id]?.bans[account] !== undefined) return 'banned' as const;
    if (v && restrictedAt(moderation[l.id], account, clock)) return 'restricted' as const;
    if (v && v.status === 'invited') return 'invited' as const;
    if (v?.status === 'joined') return 'member' as const;
    if (v?.status === 'left' && roomRequests[l.id] && requestOutcomes[l.id] === 'pending') return 'requested' as const;
    if (canRequestRejoin(v, account, moderation[l.id], clock)) return 'left' as const;
    return roomRequests[l.id] ? 'requested' as const : null;
  };
  const askToJoin = async (l: RoomListing) => {
    if (!key || busy || l.creator === account || blocked.includes(l.creator) || roomStatus(l) === 'banned') return false;
    // The request carries my public key, so no published key is needed; only the creator can read the request.
    // A rejoin must come from the key the room still holds for me (it may be a retired one).
    const sender = joinSender(l);
    if (!sender) return false;
    if (l.quantum && !pq.upgraded) { setPqUpgradeOpen(true); toast({ title: 'This room requires Quantum Shield', description: 'Upgrade your key first (free), then ask to join again.' }); return false; }
    setBusy(true);
    try {
      // The offer is an ordinary classical-encrypted handshake notice in the same transaction as the request.
      const shield = joinNeedsOffer(l) ? splitMessage(pq.roomOfferText(l.publicKey, sender.publicKey)).map(part => encryptMemo(part, l.publicKey, sender.secretKey)) : [];
      const r = await executeTransaction(buildJoinRequestActions(sender, l.creator, l.publicKey, l.id, [permission], joinNote, shield), { successTitle: `Request sent to ${l.creator}` }, { paid: true });
      if (!r.success) return false;
      [2000, 5000, 10000].forEach(ms => setTimeout(poll, ms));
    } catch (e) { toast({ title: 'Could not send', description: (e as Error).message, variant: 'destructive' }); return false; }
    finally { setBusy(false); }
    setRoomRequests(saveRoomRequest(account, l));
    toast({ title: '⏳ Request pending', description: `It stays in your Groups until ${l.creatorName || nameFor(l.creator)} accepts or declines.` });
    setAskingRoom(null);
    return true;
  };
  const listRoom = async (id: string, info: { name: string; topic: string; tags: string[] }, quantum: boolean) => {
    const v = viewById(id);
    if (!key || !v || !v.isCreator) return false;
    if (quantum && !pq.upgraded) { toast({ title: 'Upgrade your key with Quantum Shield first', description: 'Or untick "Require Quantum Shield" for this room.', variant: 'destructive' }); return false; }
    let memo: string;
    try { memo = encodeListing({ id, ...info, publicKey: keysOf(v.invite)[account] ?? key.publicKey, creatorName: key.displayName, members: Math.max(1, v.joined.length), quantum, ...(v.avatar ? { avatar: v.avatar.pixels } : {}) }); saveRoomInfo(account, id, info); }
    catch (e) { toast({ title: (e as Error).message, variant: 'destructive' }); return false; }
    // Publish the immutable protected roster privately to every member in the same paid transaction.
    const protectedMembers = moderation[id]?.protected ?? v.invite.members.map(m => m.account);
    const payload = encodeRoomPolicy(id, true, protectedMembers);
    const to = v.invite.members.map(m => m.account).filter(a => a !== account);
    // A room that is already listed pays the cheap update fee; a fresh (or re-)listing pays the 100 CHEESE listing fee.
    const isUpdate = listedIds.has(id);
    if (!canListRooms) { toast({ title: 'Only CHEESEHub admins can list public rooms', description: 'Your room stays private; you can still invite people to it.', variant: 'destructive' }); return false; }
    const done = await sendRoomPolicy(v, memo, payload, to, true, isUpdate ? ROOM_FEE_QUANTITY : LISTING_FEE_QUANTITY);
    if (done) {
      // Remembered at once; the chain listing confirms it when it is next read.
      const next = mergeQuantumRooms(loadQuantumRooms(account), [{ id, on: quantum, at: Date.now() }]);
      saveQuantumRooms(account, next); setQuantumRooms(next);
    }
    return done;
  };
  const sendRoomPolicy = async (v: InviteGroupView, memo: string, payload: string, to: string[], listed: boolean, feeQuantity = ROOM_FEE_QUANTITY) => {
    if (!key || busy) return false;
    setBusy(true);
    try {
      const actions = [...buildRoomActions(account, memo, [permission], feeQuantity), ...buildCg2Actions(key, to, keysOf(v.invite), payload, [permission])];
      const r = await executeTransaction(actions, { successTitle: listed ? (feeQuantity === LISTING_FEE_QUANTITY ? 'Room listed' : 'Listing updated') : 'Room unlisted' });
      if (!r.success || !r.txId) return false;
      setLocalListings(saveLocalListing(account, v.invite.id, listed));
      await refresh(); void refetchRooms();
      return true;
    } catch (e) { toast({ title: 'Room update failed', description: (e as Error).message, variant: 'destructive' }); return false; }
    finally { setBusy(false); }
  };
  const unlistRoom = (id: string) => {
    const v = viewById(id);
    if (!v?.isCreator) return Promise.resolve(false);
    if (v.invite.members.length > MAX_INVITE_MEMBERS) { toast({ title: 'Rooms larger than eight members must stay public', variant: 'destructive' }); return Promise.resolve(false); }
    return sendRoomPolicy(v, encodeUnlist(id), encodeRoomPolicy(id, false, moderation[id]?.protected ?? v.invite.members.map(m => m.account)), v.invite.members.map(m => m.account).filter(a => a !== account), false);
  };
  const moderationPlan = (n: NonNullable<typeof pendingModeration>) => {
    const v = viewById(n.id), state = moderation[n.id];
    if (!v || v.status !== 'joined' || !v.invite.members.some(m => m.account === n.member) || state?.bans[n.member] !== undefined) return null;
    const now = Date.now(), owner = v.isCreator;
    if (n.action === 'report') {
      // Members report to the owner and current admins; admins escalate to the owner only. Owners ban directly.
      const role = roomRole(state, v.invite, account, now);
      if (owner || !state?.listed || !n.target || n.member === account || n.member === v.invite.creator || restrictedAt(state, account, now)) return null;
      const to = role === 'admin' ? [v.invite.creator] : [v.invite.creator, ...state.admins.filter(a => a !== account && !restrictedAt(state, a, now) && v.invite.members.some(m => m.account === a))];
      const payload = encodeReport(n.id, n.member, n.target, role === 'admin' ? 'owner' : 'admin');
      return { v, to, payload, policy: null, cost: `${parseFloat(cg2Cost(payload, to.length)).toFixed(4)} CHEESE` };
    }
    // Owners act on their own listing; admins only inside a verified public-room policy.
    if (owner ? !listedIds.has(n.id) : roomRole(state, v.invite, account, now) !== 'admin') return null;
    let payload: string;
    if (n.action === 'mute') { if (!n.minutes || !canMuteMember(state ?? { listed: true, protected: [], bans: {}, mutes: {}, admins: [], collapses: {} }, v.invite, account, n.member, now)) return null; payload = encodeModeration(n.id, n.member, n.minutes); }
    else if (n.action === 'ban') { if (!owner || !state || state.protected.includes(n.member) || n.member === account) return null; payload = encodeModeration(n.id, n.member); }
    else if (n.action === 'admin' || n.action === 'unadmin') { if (!owner || n.member === account || (n.action === 'admin') === !!state?.admins.includes(n.member)) return null; payload = encodeAdmin(n.id, n.member, n.action === 'admin'); }
    else if (n.action === 'founder') { if (!owner || n.member === account || founderBadges(state, v.invite, true).includes(n.member) || founderBadges(state, v.invite, true).length >= MAX_FOUNDERS) return null; payload = encodeFounder(n.id, n.member); }
    else { if (!n.target || (!owner && !canCollapseAuthor(state, v.invite, account, n.member, now)) || state?.collapses[`${n.member}:${n.target}`]) return null; payload = encodeCollapse(n.id, n.member, n.target); }
    const policy = !state && owner ? encodeRoomPolicy(n.id, true, v.invite.members.map(m => m.account)) : null;
    const to = v.invite.members.map(m => m.account).filter(a => a !== account && state?.bans[a] === undefined);
    if (!to.length) return null;
    return { v, to, payload, policy, cost: `${(parseFloat(cg2Cost(payload, to.length)) + (policy ? parseFloat(cg2Cost(policy, to.length)) : 0)).toFixed(4)} CHEESE` };
  };
  const moderationTitles = { mute: 'Member muted', ban: 'Member removed', admin: 'Admin appointed', unadmin: 'Admin removed', founder: 'Founder added', collapse: 'Message collapsed', report: 'Report sent' } as const;
  const confirmModeration = async () => {
    if (!key || !pendingModeration || busy) return false;
    const plan = moderationPlan(pendingModeration);
    if (!plan) return false;
    setBusy(true);
    try {
      const actions = [...(plan.policy ? buildCg2Actions(key, plan.to, keysOf(plan.v.invite), plan.policy, [permission]) : []), ...buildCg2Actions(key, plan.to, keysOf(plan.v.invite), plan.payload, [permission])];
      // Removing someone from a shared-key room rotates the key for everyone else in the same transaction.
      const rk = pendingModeration.action === 'ban' ? roomKeysNow[plan.v.invite.id] : undefined;
      const keepers = plan.to.filter(a => a !== pendingModeration.member);
      if (rk && keepers.length) actions.push(...(isQuantumRoom(plan.v.invite.id) ? shieldedKeyActions(plan.v.invite, plan.v, {}, [], true, [pendingModeration.member])
        : buildCg2Actions(key, keepers, keysOf(plan.v.invite), encodeRoomKeyControl(plan.v.invite.id, rk.epoch + 1, newRoomKeyBytes()), [permission])));
      const r = await executeTransaction(actions, { successTitle: moderationTitles[pendingModeration.action] });
      if (!r.success || !r.txId) return false;
      setPendingModeration(null); await refresh();
      return true;
    } catch (e) { toast({ title: 'Moderation failed', description: (e as Error).message, variant: 'destructive' }); return false; }
    finally { setBusy(false); }
  };
  /** The creator adds the requester by sending the grown invite to every member (old members keep their keys). */
  const joinPlan = (r: JoinRequest, note = joinNote) => {
    if (!joinRequests.some(p => p.groupId === r.groupId && p.from === r.from && p.time === r.time && p.publicKey === r.publicKey)) return null;
    const v = viewById(r.groupId);
    const shield = joinShield(r);
    if (shield.quantum && (shield.blocked || !shield.pair)) return null;
    const retained = v?.invite.members.find(m => m.account === r.from);
    if (!v || !v.isCreator || !listedIds.has(r.groupId) || (retained ? !v.left.includes(r.from) || retained.publicKey !== r.publicKey : v.invite.members.length >= MAX_PUBLIC_ROOM_MEMBERS) || restrictedAt(moderation[r.groupId], r.from, Date.now())) return null;
    if (v.invite.members.length > MAX_INVITE_MEMBERS && !moderation[r.groupId]?.listed) return null;
    const updated: InviteGroup = { ...v.invite, name: v.name, avatar: v.avatar, publicRoom: true, members: retained ? v.invite.members : [...v.invite.members, { account: r.from, publicKey: r.publicKey }] };
    let payload: string;
    try { payload = encodeAdmission(updated, note); } catch { return null; }
    const to = v.invite.members.map(m => m.account).filter(a => a !== account && a !== r.from && moderation[v.invite.id]?.bans[a] === undefined);
    const delta = retained ? encodeReadmit(updated.id, r.from) : encodeMemberAdd(v.invite, { account: r.from, publicKey: r.publicKey });
    const state = moderation[updated.id];
    const policy = encodeRoomPolicy(updated.id, true, state?.protected ?? v.invite.members.map(m => m.account));
    const snapshot = encodePolicySnapshot(updated.id, state?.protected ?? v.invite.members.map(m => m.account), Object.keys(state?.bans ?? {}), Object.entries(state?.mutes ?? {}).flatMap(([a, intervals]) => {
      const longest = intervals.filter(m => m.until > Date.now()).sort((a, b) => b.until - a.until)[0];
      return longest ? [[a, longest.from, longest.until] as [string, number, number]] : [];
    }), state?.admins ?? [], v.left.filter(a => a !== v.invite.creator && a !== account && a !== r.from));
    // Members' current names/pictures for the newcomer (owner first, then admins and founders), within one message's size.
    let profiles: string | null = null;
    try { profiles = encodeRoomProfiles(updated.id, roomProfileEntries(v.invite, { account, displayName: key?.displayName, avatar: key?.avatar }, names, avatars, roomProfiles, [...(state?.admins ?? []), ...(state?.protected ?? [])])); } catch { profiles = null; }
    const deltaTo = retained ? [...to, r.from] : to;
    // Quantum Shield: the accept notice for the requester's key, plus the shielded room key copies.
    const shieldCost = shield.quantum ? (shield.ready === 'offer' ? parseFloat(groupMessageCost(pq.acceptParts, 1)) : 0) + parseFloat(groupMessageCost(1, shieldedKeyCopies(updated, v, [r.from], [r.from]))) : 0;
    const padDefault = roomPadDefaults[updated.id] === true && roomKeysNow[updated.id] ? encodeRoomPad(updated.id, true) : null;
    return { v, updated, payload, delta, deltaTo, policy, snapshot, profiles, to, shield, padDefault, cost: `${(shieldCost + (padDefault ? parseFloat(cg2Cost(padDefault, 1)) : 0) + parseFloat(cg2Cost(payload, 1)) + (deltaTo.length ? parseFloat(cg2Cost(delta, deltaTo.length)) : 0) + parseFloat(cg2Cost(policy, to.length + 1)) + parseFloat(cg2Cost(snapshot, 1)) + (profiles ? parseFloat(cg2Cost(profiles, 1)) : 0)).toFixed(4)} CHEESE` };
  };
  const confirmJoin = async () => {
    if (!acceptingJoin || busy) return false;
    const plan = joinPlan(acceptingJoin);
    if (!plan) { toast({ title: 'This room is full or the request is out of date', variant: 'destructive' }); setAcceptingJoin(null); return false; }
    if (!key) return false;
    // A Quantum Shield room answers the requester's shield key and seals the room key under that link;
    // nothing about the key ever travels under ordinary encryption.
    let keyActions: unknown[];
    try {
      if (plan.shield.quantum) {
        const sender = senderKey(key, memberKey(plan.updated, account));
        const extra: Record<string, MaskedKey> = {};
        keyActions = [];
        if (plan.shield.ready === 'offer' && plan.shield.pair) {
          const accept = pq.roomAccept(plan.shield.pair);
          extra[acceptingJoin.from] = accept.key;
          keyActions.push(...buildSendMessageActions(sender.account, acceptingJoin.from, splitMessage(accept.text).map(part => encryptMemo(part, acceptingJoin.publicKey, sender.secretKey)), [permission], false));
        }
        keyActions.push(...shieldedKeyActions(plan.updated, plan.v, extra, [acceptingJoin.from]));
      } else keyActions = roomKeysNow[plan.updated.id] ? buildCg2Actions(key, [acceptingJoin.from], keysOf(plan.updated), encodeRoomKeyControl(plan.updated.id, roomKeysNow[plan.updated.id].epoch, roomKeysNow[plan.updated.id].key), [permission])
        : roomKeyOffs.some(off => off.room === plan.updated.id) ? buildCg2Actions(key, [acceptingJoin.from], keysOf(plan.updated), encodeRoomKeyOff(plan.updated.id, latestRoomKeyEpoch(plan.updated.id, roomKeyList, roomKeyOffs)), [permission]) : [];
    } catch (e) { toast({ title: 'Quantum Shield', description: (e as Error).message, variant: 'destructive' }); return false; }
    // A newcomer learns the room's padding default in the same transaction (only sent while it is on).
    if (plan.padDefault) keyActions.push(...buildCg2Actions(key, [acceptingJoin.from], keysOf(plan.updated), plan.padDefault, [permission]));
    const actions = [...buildCg2Actions(key, [acceptingJoin.from], keysOf(plan.updated), plan.payload, [permission]), ...(plan.deltaTo.length ? buildCg2Actions(key, plan.deltaTo, keysOf(plan.updated), plan.delta, [permission]) : []), ...buildCg2Actions(key, [acceptingJoin.from], keysOf(plan.updated), plan.snapshot, [permission]), ...(plan.profiles ? buildCg2Actions(key, [acceptingJoin.from], keysOf(plan.updated), plan.profiles, [permission]) : []), ...buildCg2Actions(key, [...plan.to, acceptingJoin.from], keysOf(plan.updated), plan.policy, [permission]),
      ...keyActions];
    setBusy(true);
    let r;
    try { r = await executeTransaction(actions, { successTitle: `${acceptingJoin.from} invited to ${plan.v.name}` }); }
    catch (e) { toast({ title: 'Invite failed', description: (e as Error).message, variant: 'destructive' }); return false; }
    finally { setBusy(false); }
    if (!r.success || !r.txId) return false;
    // Consume this request immediately, even if the history node has not indexed the admission yet.
    setJoinDeclines(declineJoin(account, acceptingJoin.groupId, acceptingJoin.from, acceptingJoin.time));
    await refresh();
    const next = { ...inviteStore, [plan.updated.id]: plan.updated };
    saveInvites(account, next); setInviteStore(next);
    setAcceptingJoin(null);
    return true;
  };

  const declinePayload = (r: JoinRequest) => { try { return encodeNotice('join-no', r.groupId, joinNote); } catch { return encodeNotice('join-no', r.groupId); } };
  const confirmDecline = async () => {
    const r = decliningJoin;
    if (!r || !key || busy) return false;
    if (!joinRequests.some(p => p.groupId === r.groupId && p.from === r.from && p.time === r.time && p.publicKey === r.publicKey)) { setDecliningJoin(null); return false; }
    setBusy(true);
    try {
      // Encrypted to the key carried in the request, so a requester who never published can still read it.
      const res = await executeTransaction(buildCg2Actions(key, [r.from], { [r.from]: r.publicKey, [account]: viewById(r.groupId)?.invite.members.find(m => m.account === account)?.publicKey ?? key.publicKey }, declinePayload(r), [permission]), { successTitle: `Declined ${r.from}` });
      if (!res.success || !res.txId) return false;
    } catch (e) { toast({ title: 'Could not decline', description: (e as Error).message, variant: 'destructive' }); return false; }
    finally { setBusy(false); }
    setJoinDeclines(declineJoin(account, r.groupId, r.from, r.time));
    setDecliningJoin(null);
    return true;
  };

  const hasNft = parseNftMessage(text).some(seg => seg.type === 'nft');
  const tipCommand = isTipCommand(text) ? parseTipCommand(text) : null;
  const tipLine = tipCommand?.ok && replyingTo && replyingTo.author !== account ? encodeTip({ recipient: replyingTo.author, amount: tipCommand.amount, note: tipCommand.note }) : null;
  const typed = tipLine ?? text;
  const body = replyingTo && text.trim() ? encodeReply(replyingTo, typed) : typed;
  const outgoing = editingMessage && body.trim() ? encodeEdit(editTarget(editingMessage), body) : body;
  const measureDraft = (draft: string) => {
    const tip = isTipCommand(draft) ? parseTipCommand(draft) : null;
    const typedDraft = tip?.ok && replyingTo && replyingTo.author !== account
      ? encodeTip({ recipient: replyingTo.author, amount: tip.amount, note: tip.note }) : draft;
    const replyDraft = replyingTo && draft.trim() ? encodeReply(replyingTo, typedDraft) : typedDraft;
    const payload = editingMessage && replyDraft.trim() ? encodeEdit(editTarget(editingMessage), replyDraft) : replyDraft;
    const estimate = activeInvite ? inviteTextSize(activeInvite.invite.id, payload) : activeGroup ? groupMessageSize(activeGroup, payload)
      : { bytes: plaintextBytes(payload), parts: partCount(payload), maxBytes: MAX_MESSAGE_BYTES };
    return paddedMessageSize(estimate, paddingHere, padByRoom);
  };
  const { bytes, parts, maxBytes, tooLong, fillerParts } = measureDraft(text);
  const copies = activeGroup || activeInvite ? recipients.length : 1;
  // A shared-key room sends text as one copy to eosio.null.
  const textCopies = activeInvite && roomKeysNow[activeInvite.invite.id] ? 1 : copies;
  // Filler parts (size padding) are charged like any other part: private chats and shared-key rooms only.
  const billedParts = (parts || 1) + fillerParts;
  const totalCost = !burnPeer && sponsorUnits >= billedParts * SPONSOR_PART_UNITS && !isTipCommand(text) && !isRainCommand(text) ? 'Free message'
    : activeGroup || activeInvite ? groupMessageCost(billedParts, textCopies, hasNft) : messageCost(billedParts, hasNft);
  const fileInput = (
    <input ref={fileRef} type="file" className="hidden"
      onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
  );
  const profileEditor = editingAvatar && <AvatarEditor account={account} avatar={settingUpProfile ? undefined : key?.avatar}
    displayName={settingUpProfile ? undefined : key?.displayName} bio={settingUpProfile ? undefined : key?.bio} initialSetup={settingUpProfile}
    onClose={() => { if (settingUpProfile) void completeProfile(accountAvatar(account)); else setEditingAvatar(false); }}
    onSave={() => {}} onSaveProfile={(avatar, displayName, bio) => void completeProfile(avatar, displayName, bio)} />;
  const profileDialog = profileOf && <CryptProfileDialog account={profileOf} self={profileOf === account} name={nameFor(profileOf)}
    sharedName={profileOf === account ? key?.displayName : shownNames[profileOf]} nickname={nicknames[profileOf]}
    avatar={profileOf === account ? key?.avatar : shownAvatars[profileOf]} bio={profileOf === account ? key?.bio : bios[profileOf]}
    onClose={() => setProfileOf(null)} onEditProfile={() => setEditingAvatar(true)}
    onMessage={contacts[profileOf] && !blocked.includes(profileOf) ? () => { setActive(profileOf); setText(''); } : undefined}
    onEditNickname={profileOf !== account ? () => setEditingFriend(profileOf) : undefined}
    friend={friendAction({ from: profileOf })}
    onBlock={profileOf !== account && !blocked.includes(profileOf) ? () => { if (window.confirm(`Block ${profileOf}? Their messages will be hidden on this device.`)) blockAccount(profileOf); } : undefined} />;

  const creationDialog = pendingProfile && <CryptCreationPaymentDialog account={account} busy={busy} agreed={creationAgreed} canLock={canLock}
    device={anchorDevice} onDevice={setAnchorDevice}
    onCancel={() => setPendingProfile(null)} onRecover={txId => recoverPaidSetup(txId, pendingProfile)} onPay={() => void payAndCreateKey()} />;
  const setupApprovalDialog = setupGuide.approval && <CryptSetupApprovalDialog approval={setupGuide.approval}
    device={anchorDevice} onDevice={setAnchorDevice} onApprove={setupGuide.approve} onPause={setupGuide.pause} />;

  const receiveBar = <div className="flex justify-end px-2 pb-2">
    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setReceiveOpen(true)}>📷 Receive from another device</Button>
    <DeviceTransferReceiveDialog open={receiveOpen} onOpenChange={setReceiveOpen} account={account} onImported={() => window.location.reload()} />
  </div>;

  // Locked: nothing is drawn while a cold lock finishes forgetting this device's key copy.
  if (locking) return null;
  if (!candidateKey && lockedFile) {
    return <>{setupApprovalDialog}{fileInput}{receiveBar}<CryptLockGate account={account} busy={busy} canLock={canLock} unlock
      restoring={searchingVault} onRestore={() => fileRef.current?.click()} onLock={() => {
        setBusy(true);
        void unlockFile(lockedFile).catch(e => toast({ title: 'Could not unlock your key', description: (e as Error).message, variant: 'destructive' })).finally(() => setBusy(false));
      }} /></>;
  }
  if (candidateKey && !key) {
    return <>{setupApprovalDialog}{fileInput}{receiveBar}<CryptLockGate account={account} busy={busy} canLock={canLock}
      restoring={searchingVault} onLock={() => void lockKey()} onRestore={() => fileRef.current?.click()} /></>;
  }
  if (!key) {
    return (<>{setupApprovalDialog}{receiveBar}
      <CryptKeySetup account={account} fileInput={fileInput} profileEditor={profileEditor} creationDialog={creationDialog}
        fileRef={fileRef} searchingVault={searchingVault} hasSavedVault={!!vault} canCreate={canLock}
        recovery={canLock ? <CryptSetupRecovery account={account} busy={busy} onRecover={recoverPaidSetup} /> : undefined}
        openSavedFolder={() => void openVaultFolder(false)} pickFolder={() => void openVaultFolder(true)} makeKey={makeKey} />
    </>);
  }


  return (
    <CryptTrustContext.Provider value={account}>
    <div className={cn('w-full rounded-lg border border-cheese/20 bg-card/80 overflow-hidden flex flex-col md:grid h-[80dvh] min-h-[480px] md:grid-cols-[240px_1fr] md:grid-rows-[auto_1fr]')}>
      {fileInput}
      {setupApprovalDialog}
      <Dialog open={!!pendingRain && pendingRain.chat === active && pendingRain.draft === text} onOpenChange={o => { if (!o) setPendingRain(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>🌧️ Make it rain?</DialogTitle><DialogDescription>Review the direct payments before approving them in Anchor.</DialogDescription></DialogHeader>
          {pendingRain && <div className="space-y-2 text-sm">
            <p>{rainTotal(pendingRain.rain)} {RAIN_TOKENS[pendingRain.rain.token].symbol} shared between {pendingRain.rain.recipients.length} recent unique chatters.</p>
            {pendingRain.rain.recipients.length < pendingRain.requested && <p className="text-primary">Only {pendingRain.rain.recipients.length} eligible chatters were found in readable history. The full amount will be split between these accounts.</p>}
            <ul className="max-h-60 overflow-y-auto">{pendingRain.rain.recipients.map(r => <li key={r.account}>@{r.account} — {r.amount} {RAIN_TOKENS[pendingRain.rain.token].symbol}</li>)}</ul>
            <p className="text-muted-foreground">Your command is posted before the payments and receipt card, all in one approval. Payments are final. Sender, recipients and amounts are public on WAX, even in a shared-key room. Both the command and card have normal message fees paid in CHEESE. An indivisible base-unit remainder goes to the most recent chatters.</p>
          </div>}
          <div className="flex gap-2"><Button variant="outline" onClick={() => setPendingRain(null)}>Cancel</Button><Button disabled={busy} onClick={() => { const p = pendingRain; setPendingRain(null); if (p && p.chat === active && p.draft === text) void send(undefined, p.rain); }}>Rain & send</Button></div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!pendingTip} onOpenChange={o => { if (!o) setPendingTip(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader className="text-center">
            <div aria-hidden className="mx-auto mb-2 text-4xl">🧀</div>
            <DialogTitle className="text-center">Send a tip?</DialogTitle>
            <DialogDescription className="text-center">
              {pendingTip && <>Send <strong>{pendingTip.tip.amount} CHEESE</strong> from your wallet directly to <strong>{pendingTip.tip.recipient}</strong>, plus the normal message fee.</>}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>Tips go wallet to wallet and are final — they cannot be reversed. The amount, sender and receiver are public on the blockchain; your note stays private inside the encrypted message.</p>
            {pendingTip && pendingTip.balance !== null && pendingTip.balance < Number(pendingTip.tip.amount) && <p className="text-destructive">Your CHEESE balance ({pendingTip.balance.toFixed(4)}) looks too low for this tip.</p>}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setPendingTip(null)}>Cancel</Button>
            <Button className="flex-1" disabled={busy} onClick={() => { const t = pendingTip?.tip; setPendingTip(null); if (t) void send(t); }}>Tip & send</Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!sendDeclined} onOpenChange={o => { if (!o) setSendDeclined(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader className="text-center">
            <div aria-hidden className="mx-auto mb-2 text-4xl">❌</div>
            <DialogTitle className="text-center">Transaction declined</DialogTitle>
            <DialogDescription className="text-center">Your message was not sent. {sendDeclined}</DialogDescription>
          </DialogHeader>
          {sendDeclined === RESOURCE_SHORTAGE_MESSAGE ? (
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setSendDeclined(null)}>OK</Button>
              <Button className="flex-1" onClick={() => { window.location.assign(`${import.meta.env.BASE_URL.replace(/\/$/, '')}/powerup`); }}>⚡ Open CHEESEUp</Button>
            </div>
          ) : <Button onClick={() => setSendDeclined(null)} className="w-full">OK</Button>}
        </DialogContent>
      </Dialog>
      {rotateStep && <CryptRotateDialog step={rotateStep} friends={rotateStep === 'announce' ? rot.pendingFriends.length : Object.keys(contacts).filter(c => !blocked.includes(c)).length}
        roomCount={Object.values(roomKeys).reduce((a, b) => a + b, 0)} busy={busy} costFor={rot.announceCost}
        onCreate={() => void confirmRotateCreate()} onAnnounce={p => void confirmRotateAnnounce(p)} onClose={() => setRotateStep(null)} />}
      {backupKey && <VaultPrompt cryptKey={backupKey} onSaved={backupSaved} onDownload={backupDownloaded}
        onConfirmed={() => { setBackupKey(null); setShowSharePrompt(true); }} guided />}
      {creatingGroup && <CreateGroupDialog contacts={contacts} avatars={avatars} nameFor={nameFor} busy={busy} onClose={() => setCreatingGroup(false)}
        onCreate={createInviteGroup}
        costFor={(name, members, avatar) => { try { const d = draftInvite(name, members, avatar); return d ? cg2Cost(encodeInvite(d), members.length) : ''; } catch { return ''; } }} />}
      {pendingNotice && (() => {
        const plan = noticePlan(pendingNotice);
        if (!plan) return null;
        const who = pendingNotice.to ? nameFor(pendingNotice.to) : '';
        const copy = {
          joined: { title: `👥 Join ${plan.v.name}`, description: plan.to.length ? `Tells the ${plan.to.length} other member${plan.to.length > 1 ? 's' : ''} you joined, in encrypted messages. You'll then get new group messages.` : 'Nobody else can receive a notice, so nothing is sent.', label: plan.to.length ? 'Pay & join' : 'Join' },
          leave: { title: `🚪 Leave ${plan.v.name}`, description: plan.to.length ? `Tells the ${plan.to.length} member${plan.to.length > 1 ? 's' : ''} still in the group that you left, so they stop sending you copies. The group leaves your list and its conversation is no longer shown here.` : 'Nobody else is in the group, so nothing is sent. The group leaves your list.', label: plan.to.length ? 'Pay & leave' : 'Leave' },
          friend: { title: `🤝 Friend request to ${who}`, description: `Sent encrypted to ${who} only. If they accept, you become friends and can message each other directly.`, label: 'Pay & send request' },
          'friend-ok': { title: `🤝 Accept ${who}`, description: `Adds ${who} as a friend using the key ${plan.v.name} introduced, and lets them know in an encrypted message.`, label: 'Pay & accept' },
          profile: { title: `📣 Share my name & picture with ${plan.v.name}`, description: plan.to.length ? `Sends your current name${key.displayName ? ` (${key.displayName})` : ''} and picture, encrypted, to the ${plan.to.length} member${plan.to.length > 1 ? 's' : ''} in this group, including people who aren't your friends. It never shows as a chat message, and doesn't make anyone a friend. Your WAX account stays your identity; people's own nicknames for you still win.` : 'Nobody else is in the group yet, so nothing is sent.', label: plan.to.length ? 'Pay & share' : 'Close' },
        }[pendingNotice.kind];
        return <PaidActionDialog title={copy.title} description={copy.description} cost={plan.cost} confirmLabel={copy.label} busy={busy}
          onConfirm={confirmNotice} onClose={() => setPendingNotice(null)} />;
      })()}
      {editingInvite && !paintingInvite && (() => {
        const v = viewById(editingInvite.id);
        if (!v) return null;
        let metaCost = '';
        try { metaCost = cg2Cost(encodeMeta(v.invite.id, editingInvite.name, editingInvite.avatar), v.invite.members.length - 1); } catch { metaCost = ''; }
        const isListed = listedIds.has(v.invite.id);
        const policyCost = parseFloat(cg2Cost(encodeRoomPolicy(v.invite.id, !isListed, moderation[v.invite.id]?.protected ?? v.invite.members.map(m => m.account)), v.invite.members.length - 1));
        const current = listings.find(l => l.creator === account && l.id === v.invite.id);
        const saved = loadRoomInfo(account)[v.invite.id];
        const fee = (q: string) => `${(parseFloat(q) + policyCost).toFixed(4)} CHEESE`;
        return <RoomSettingsDialog groupId={v.invite.id} groupName={editingInvite.name} groupAvatar={editingInvite.avatar}
          members={Math.max(1, v.joined.length)} publicKey={keysOf(v.invite)[account] ?? key.publicKey} creatorName={key.displayName} listed={isListed} canList={canListRooms} busy={busy}
          metaCost={metaCost} onNameChange={name => setEditingInvite({ ...editingInvite, name })} onPaint={() => setPaintingInvite(true)} onUpdateMeta={confirmMeta}
          listCost={fee(LISTING_FEE_QUANTITY)} updateCost={fee(ROOM_FEE_QUANTITY)} unlistCost={fee(ROOM_FEE_QUANTITY)}
          initialName={current?.name ?? v.name} initialTopic={(current ?? saved)?.topic ?? ''} initialTags={(current ?? saved)?.tags ?? []}
          initialQuantum={isListed ? isQuantumRoom(v.invite.id) : undefined} quantumReady={pq.upgraded} onUpgradeQuantum={() => setPqUpgradeOpen(true)}
          onList={(info, quantum) => listRoom(v.invite.id, info, quantum)} onUnlist={() => unlistRoom(v.invite.id)}
          onEditLog={v.isCreator && isListed ? () => setEditLogRoom(v.invite.id) : undefined}
          onClose={() => setEditingInvite(null)} />;
      })()}
      {pendingPin && <PaidActionDialog title={pendingPin.on ? '📌 Unpin message' : '📌 Pin message'} description={pendingPin.on ? 'Remove this message from the top of the chat. It stays in pinned message history.' : 'Show this message at the top of the chat for room members.'} cost={pinPlan(pendingPin)?.cost ?? 'Unavailable'} confirmLabel={pendingPin.on ? 'Confirm unpin' : 'Confirm pin'} busy={busy} onConfirm={confirmPin} onClose={() => setPendingPin(null)} />}
      {pendingModeration && (() => {
        const plan = moderationPlan(pendingModeration);
        if (!plan) return null;
        const who = nameFor(pendingModeration.member);
        const copy = {
          mute: { title: `🔇 Mute ${who}`, description: `Mute for ${pendingModeration.minutes} minutes. Messages sent during the mute stay hidden after it ends.`, confirm: 'Pay & mute' },
          ban: { title: `🚫 Remove ${who}`, description: 'Exclude this member from future room messages. Existing blockchain copies and keys cannot be revoked.', confirm: 'Pay & remove' },
          admin: { title: `🛡️ Make ${who} an admin`, description: 'Admins can mute anyone except you and collapse messages from members who joined after the room went public. They cannot remove members or appoint admins.', confirm: 'Pay & appoint' },
          unadmin: { title: `🛡️ Remove ${who} as admin`, description: `${who} goes back to being a regular member. Their earlier mutes and collapses stay in place.`, confirm: 'Pay & remove admin' },
          founder: { title: `⭐ Make ${who} a Founder`, description: `${who} gets the Founder badge permanently: they can never be banned, and admins can never collapse their messages. This cannot be undone, even by you.`, confirm: 'Pay & make founder' },
          report: myRoomRole === 'admin'
            ? { title: `🚩 Report ${who} to the owner`, description: `Only the room owner is notified, so they can review ${who} for a ban.`, confirm: 'Pay & report' }
            : { title: `🚩 Report ${who}'s message`, description: 'The room owner and admins are notified privately and can jump to this message.', confirm: 'Pay & report' },
          collapse: { title: `🙈 Collapse ${who}'s message`, description: 'Every member sees this message collapsed. Room moderators can still open it. The blockchain copy cannot be deleted.', confirm: 'Pay & collapse' },
        }[pendingModeration.action];
        return <PaidActionDialog title={copy.title} description={copy.description} cost={plan.cost} confirmLabel={copy.confirm} busy={busy} onConfirm={confirmModeration} onClose={() => setPendingModeration(null)} />;
      })()}
      {editLogRoom && (() => {
        const v = viewById(editLogRoom);
        if (!v?.isCreator || !listedIds.has(editLogRoom)) return null;
        return <EditedMessagesDialog entries={publicEditLog(edited.log, editLogRoom, v.invite.creator, account, true, clock)} nameFor={nameFor} onClose={() => setEditLogRoom(null)} />;
      })()}
      {editingInvite && paintingInvite && <AvatarEditor account="group" avatar={editingInvite.avatar} title="🎨 Group picture"
        onClose={() => setPaintingInvite(false)} onSave={a => { setEditingInvite({ ...editingInvite, avatar: a }); setPaintingInvite(false); }} />}
      {editingFriend && <FriendNameDialog account={editingFriend} nickname={nicknames[editingFriend]} sharedName={names[editingFriend]} onClose={() => setEditingFriend(null)} onSave={name => {
        saveCryptName(account, editingFriend, name, 'nicknames'); setNicknames(loadCryptNames(account, 'nicknames')); setEditingFriend(null);
      }} />}
      {attachingNft && <Dialog open onOpenChange={o => { if (!o) setAttachingNft(false); }}>
        <DialogContent className="max-w-2xl h-[min(760px,90dvh)] flex flex-col overflow-hidden" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>🖼️ Attach an NFT</DialogTitle></DialogHeader>
          <p className="text-xs text-muted-foreground">Pick any NFT. If it has sound, a play button appears in the chat. Only the NFT's asset ID is added to your encrypted message; the artwork and sound are public on WAX.</p>
          <WalletAvatarPicker account={account} busy={false} fillHeight onPick={nft => {
            setText(t => `${t.trimEnd()}${t.trim() ? ' ' : ''}${nftToken(nft.asset_id)} `); setAttachingNft(false);
          }} />
        </DialogContent>
      </Dialog>}
      {profileEditor}
      {profileDialog}
      {friendBackup.file && <CryptFriendBackupDialog file={friendBackup.file} busy={friendBackup.busy} error={friendBackup.error}
        onSave={() => void friendBackup.save()} onSkip={friendBackup.skip} />}
      {creationDialog}
      {(showSharePrompt || showPublishPrompt) && key && <ShareKeyDialog account={account} publishOnly={showPublishPrompt} busy={busy} agreed={publishAgreed} onAgreedChange={setPublishAgreed} onClose={() => { setShowSharePrompt(false); setShowPublishPrompt(false); setPublishAgreed(true); }}
        onDownload={() => { void sharePublicKey(); setShowSharePrompt(false); }}
        onPublish={async () => { if (await publish()) { setShowSharePrompt(false); setShowPublishPrompt(false); setPublishAgreed(true); } }} />}
      {sharingProfile && key && (() => {
        // Friends in stealth chats are skipped: a profile update is a direct copy that would name them on chain.
        const to = profileRecipients(account, contacts, groups.map(g => g.members), [...blocked, ...removedContacts, ...stealthFriends(footprint, account)]);
        const parts = profileNoteParts(key);
        const rooms = inviteViews.filter(v => v.status === 'joined').flatMap(v => {
          const plan = noticePlan({ kind: 'profile', id: v.invite.id });
          return plan && plan.to.length ? [{ id: v.invite.id, name: v.name, count: plan.to.length, cost: plan.cost }] : [];
        });
        return <ProfileShareDialog recipients={to.map(nameFor)} cost={to.length ? profileNoteCost(parts, to.length) : ''} busy={busy}
          rooms={rooms} onShareRoom={id => { setSharingProfile(false); requestNotice({ kind: 'profile', id }); }}
          onClose={() => setSharingProfile(false)} onSend={async () => { if (await sendProfileNote(to)) setSharingProfile(false); }} />;
      })()}
      {showBlocked && <BlockedDialog blocked={blocked} onBlock={blockAccount} onUnblock={unblockAccount} onClose={() => setShowBlocked(false)} />}
      {addingFriend && <Dialog open onOpenChange={o => { if (!o) setAddingFriend(false); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>🤝 Add a friend</DialogTitle>
            <DialogDescription>Find them by WAX account (if they published their key) or import their public key file.</DialogDescription>
          </DialogHeader>
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void addContact(); }}>
            <Input autoFocus value={newContact} maxLength={12} onChange={(e) => setNewContact(e.target.value)} placeholder="account.wam" aria-label="Friend's WAX account" />
            <Button type="submit" disabled={busy} className="bg-cheese text-primary-foreground hover:bg-cheese/90">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Find'}</Button>
          </form>
          <Button variant="outline" onClick={() => { setAddingFriend(false); fileRef.current?.click(); }}><Upload className="h-4 w-4" /> Import public key file</Button>
        </DialogContent>
      </Dialog>}
      <DiscoverRoomsDialog open={roomsOpen} onOpenChange={setRoomsOpen} listings={directoryListings} loading={roomsLoading}
        refresh={() => void refetchRooms()} account={account} nameFor={nameFor} roomStatus={roomStatus} joinCost={roomJoinCost} joinCostFor={roomJoinCostFor} onAsk={l => { setRoomsOpen(false); setJoinNote(''); setAskingRoom(l); }}
        onReport={l => { setRoomsOpen(false); setReportingRoom(l); }} />
      {reportingRoom && <ReportRoomDialog room={reportingRoom} busy={reportBusy} onReport={reason => void reportRoom(reportingRoom, reason)} onClose={() => setReportingRoom(null)} />}
      {askingRoom && <PaidActionDialog title={`🌐 Ask to join ${askingRoom.name}`} cost={roomJoinCostFor(askingRoom)} confirmLabel={askingRoom.quantum && !pq.upgraded ? 'Upgrade key first' : 'Pay & ask'} busy={busy}
        description={`Sends ${askingRoom.creatorName || nameFor(askingRoom.creator)} an encrypted request at the ordinary message rate, with no extra owner fee. If they accept, an invite appears in your Groups and you choose Join or Decline. The request payment is not refunded if declined.${askingRoom.quantum ? (pq.upgraded ? (joinNeedsOffer(askingRoom) ? ` ⚛️ This room requires Quantum Shield (experimental, not independently reviewed), so the request also carries your shield key: ${pq.offerParts} extra message parts.` : ' ⚛️ This room requires Quantum Shield; you already have a shield link with its owner.') : ' ⚛️ This room requires Quantum Shield (experimental). Your key needs the free upgrade first; nothing is sent until then.') : ''}`}
        onConfirm={() => askToJoin(askingRoom)} onClose={() => setAskingRoom(null)}>
        <JoinNoteField value={joinNote} onChange={setJoinNote} disabled={busy} placeholder="e.g. Hey, it's John from work" />
      </PaidActionDialog>}
      {acceptingJoin && (() => {
        const plan = joinPlan(acceptingJoin);
        if (!plan) return null;
        return <PaidActionDialog title={`🌐 Add ${nameFor(acceptingJoin.from)} to ${plan.v.name}`} cost={plan.cost} confirmLabel="Pay & invite" busy={busy}
          description={`Sends ${acceptingJoin.from} a complete encrypted invite and notifies ${plan.to.length} existing members of the addition. ${acceptingJoin.from} then chooses Join or Decline. Existing members and their keys stay the same.`}
          onConfirm={confirmJoin} onClose={() => setAcceptingJoin(null)}>
        <JoinNoteField value={joinNote} onChange={setJoinNote} disabled={busy} placeholder="e.g. You're in!" />
      </PaidActionDialog>;
      })()}
      {decliningJoin && <PaidActionDialog title={`🌐 Decline ${nameFor(decliningJoin.from)}`} cost={cg2Cost(declinePayload(decliningJoin), 1)} confirmLabel="Pay & decline" busy={busy}
        description={`Sends ${decliningJoin.from} an encrypted note saying their request to join ${viewById(decliningJoin.groupId)?.name ?? 'your room'} was declined, so it stops showing as pending for them.`}
        onConfirm={confirmDecline} onClose={() => setDecliningJoin(null)}>
        <JoinNoteField value={joinNote} onChange={setJoinNote} disabled={busy} placeholder="e.g. Sorry mate" />
      </PaidActionDialog>}
      <PublicInboxDialog enabled={publicInbox} onChange={enabled => { savePublicInbox(account, enabled); setPublicInbox(enabled); }} open={inboxOpen} onOpenChange={setInboxOpen} />
                  <CryptPrivacyDialog open={privacyOpen} onOpenChange={setPrivacyOpen} mode={privacyMode} setMode={setPrivacyMode} loadFullHistory={loadFullHistory}
                    idleMinutes={idleMinutes} setIdleMinutes={setIdleMinutes} shieldOn={shieldOn} setShieldOn={setShieldOn}
                    hardening={hardening} setHardening={setHardening}
                    burnerSlot={<BurnerStrangersSetting enabled={burnerStrangers} onChange={v => { saveBurnerStrangers(account, v); setBurnerStrangers(v); }} />}
                    quantumSlot={lockedFile ? <div className="space-y-2 text-sm">
                      <p>Post-quantum key: <span className={pq.upgraded ? 'text-cheese' : 'text-muted-foreground'}>{pq.upgraded ? 'Sealed' : 'Not sealed'}</span></p>
                      <p className="text-xs text-muted-foreground">Experimental: direct chats after a handshake, and public rooms that require it. Not independently reviewed; use non-sensitive messages. Private groups are unchanged.</p>
                      {!pq.upgraded && <Button size="sm" className="bg-cheese text-primary-foreground hover:bg-cheese/90" onClick={() => setPqUpgradeOpen(true)}>Upgrade key</Button>}
                    </div> : undefined}
                    nightcrawlerSlot={privacyOpen ? <CryptNightcrawler key={account} account={account} canSetup={canLock && String(session.permission) === 'active'} execute={executeDirect} vault={vault} /> : undefined}
                    rotationSlot={lockedFile ? <CryptKeyRotationCard ageDays={rot.ageDays} retention={rot.retention} setRetention={rot.setRetention}
                      retired={rot.retired} pendingFriends={rot.pendingFriends.length} onRotate={startRotation}
                      onAnnounce={() => { setPrivacyOpen(false); setRotateStep('announce'); }} onDestroy={pub => void rot.destroyNow(pub)} /> : undefined} />
      {lockedFile && <DeviceTransferSendDialog open={moveOpen} onOpenChange={setMoveOpen} account={account} lockedKey={lockedFile} />}
      <CryptSidebar onOpenPrivacy={() => setPrivacyOpen(true)} onMoveDevice={lockedFile ? () => setMoveOpen(true) : undefined} account={account} cryptKey={key} loading={loading} refresh={refresh} setEditingAvatar={setEditingAvatar}
        menuOpen={menuOpen} setMenuOpen={setMenuOpen} fileRef={fileRef} sharePublicKey={sharePublicKey} busy={busy} publish={async () => { setPublishAgreed(true); setShowPublishPrompt(true); }}
        blocked={blocked} setShowBlocked={setShowBlocked} makeKey={makeKey} publicInbox={publicInbox} setInboxOpen={setInboxOpen}
        toggleList={toggleList} listHidden={listHidden} hiddenUnread={hiddenUnread} hiddenReplies={hiddenReplies}
        messageRequests={messageRequests} acceptRequest={acceptRequest} dismissRequest={dismissRequest} blockAccount={blockAccount}
        groupsOpen={groupsOpen} setGroupsOpen={setGroupsOpen} setCreatingGroup={setCreatingGroup} inviteViews={inviteViews}
        inviteShown={inviteShown} hiddenGroups={hiddenGroups} inviteRow={inviteRow} groups={groups} groupRow={groupRow}
        showHiddenGroups={showHiddenGroups} setShowHiddenGroups={setShowHiddenGroups} friendsOpen={friendsOpen} setFriendsOpen={setFriendsOpen}
        setAddingFriend={setAddingFriend} partners={partners} active={active} setActive={setActive} avatars={shownAvatars} nameFor={nameFor}
        contacts={contacts} lastAt={lastAt} badge={badge} removeFriend={removeFriend} setRoomsOpen={setRoomsOpen}
        backupFile={lockedFile} keyLocked={keyLocked} friendRequests={friendRequestCount} joinRequestCount={joinRequests.length}
        pendingRequests={Object.keys(roomRequests).map(requestRow).filter(Boolean)}
        joinRequestsPanel={<>
          <BurnerThreads threads={burner.threads} active={active} now={clock} busy={busy} nameFor={nameFor} avatars={shownAvatars} unread={burnerUnread}
            onOpen={peer => { setActive(burnId(peer)); setText(''); }} onNew={() => setBurnerStart({ peer: null })}
            onAccept={peer => void acceptBurner(peer)} onDecline={burner.ignore} onBlock={blockAccount}
            onCancel={(peer, sid) => void endBurner(peer, sid, 'Ephemeral (Burner) Chat proposal cancelled')}
            onTellEnded={(peer, sid) => void endBurner(peer, sid, `${nameFor(peer)} was told the chat ended`)} />
          {rot.nudge && rot.ageDays !== null && lockedFile && !hiddenGuidance.includes('key-age') && <CryptKeyAgeBanner ageDays={rot.ageDays} onRotate={startRotation} onSnooze={rot.snooze} onNever={() => hideGuidance('key-age')} />}
          {joinRequestPanel(joinRequests)}
          {(() => {
            // Unanswered invites (including owner-approved rejoins) sit with join requests so they can't be missed.
            const pendingInvites = inviteViews.filter(v => !v.isCreator && v.status === 'invited' && inviteShown(v));
            if (!pendingInvites.length) return null;
            return <section aria-label="Group invites" className="space-y-2 rounded-md border border-cheese/30 bg-cheese/5 p-2">
              <div className="px-1 text-[10px] font-bold uppercase tracking-wider text-cheese">✉️ Group invites</div>
              {pendingInvites.map(v => <div key={v.invite.id} className="space-y-1.5 px-1">
                <p className="text-xs break-words"><span className="font-semibold">{nameFor(v.invite.creator)}</span> invited you to <span className="font-semibold">{v.name}</span></p>
                {requestNotes[v.invite.id] && <p className="text-xs italic text-muted-foreground break-words">“{requestNotes[v.invite.id]}”</p>}
                <div className="flex gap-1">
                  <Button size="sm" className="h-7 flex-1 bg-cheese text-primary-foreground hover:bg-cheese/90" onClick={() => { setActive(`group:${v.invite.id}`); setPendingNotice({ kind: 'joined', id: v.invite.id }); }}>Join</Button>
                  <Button size="sm" variant="outline" className="h-7 flex-1" onClick={() => declineInvite(v.invite.id, false)}>Decline</Button>
                </div>
              </div>)}
            </section>;
          })()}
        </>} />

      <CryptChatHeader lockSlot={<Button size="sm" variant="outline" className="h-7 text-xs font-normal" onClick={panicLock} title="Lock now: clear the screen (Esc Esc or Ctrl/Cmd+Shift+L)">🔒 Lock now</Button>}
        account={account} active={active} activeGroup={activeGroup} activeInvite={activeInvite} keyAvatar={key.avatar} instantReady={instant.ready}
        avatars={shownAvatars} contacts={contacts} blocked={blocked} friendDeclines={friendDeclines} setFriendDeclines={setFriendDeclines}
        nameFor={nameFor} membersOpen={membersOpen} setMembersOpen={setMembersOpen} setPendingNotice={requestNotice}
        setEditingInvite={setEditingInvite} setEditingFriend={setEditingFriend} saveFriend={saveFriend} blockAccount={blockAccount}
        admins={activeModeration?.admins ?? []}
        onReportRoom={activeListing && activeListing.creator !== account ? () => setReportingRoom(activeListing) : undefined}
        verify={active ? verifyState(verifiedKeys, active, contacts[active]) : undefined}
        padding={active && !burnPeer && padCapable && (activeInvite ? activeInvite.status === 'joined' : !!contacts[active])
          ? { on: paddingHere, byRoom: padByRoom, roomDefault: roomPadDefault, onChange: on => setFootprint(saveFootprint(setChatPad(loadFootprint(), account, active, on))) } : undefined}
        roomPadding={activeInvite && activeInvite.isCreator && activeInvite.status === 'joined' && roomKeysNow[activeInvite.invite.id]
          ? { on: roomPadDefault, cost: cg2Cost(encodeRoomPad(activeInvite.invite.id, true), roomNoticeMembers(activeInvite).length), onChange: on => void sendRoomPad(activeInvite.invite.id, on) } : undefined}
        stealth={privateChat && active && contacts[active] ? { on: stealthHere, onChange: on => setFootprint(saveFootprint(setChatStealth(loadFootprint(), account, active, on))) } : undefined}
        burner={privateChat && active && contacts[active] && ['none', 'lost'].includes(burner.statusFor(active).state.phase) && !burner.statusFor(active).incoming
          ? { onStart: () => { if (hiddenGuidance.includes('burner-start')) void startBurner(active); else setBurnerStart({ peer: active }); } } : undefined}
        ephemeral={burnPeer ? { account: burnPeer, name: nameFor(burnPeer) } : undefined}
        quantum={pqState ? { on: pqState.on, onStart: !pqState.on && !pqState.incoming && !pqState.outgoing ? () => { if (pq.upgraded) void sendQuantumNotice('offer'); else setPqUpgradeOpen(true); } : undefined } : undefined}
        onVerify={active && contacts[active] && !activeGroup && !activeInvite ? () => setSafetyOpen(true) : undefined}
        onOpenProfile={setProfileOf}
        onSearch={() => setSearchOpen(true)} onMarkRead={markAllRead}
        sharedKey={activeInvite && activeInvite.isCreator && activeInvite.status === 'joined' && listedIds.has(activeInvite.invite.id)
          ? { on: !!roomKeysNow[activeInvite.invite.id], quantum: activeQuantum, onSend: () => void sendRoomKey(activeInvite.invite.id), onDisable: activeQuantum ? undefined : () => void sendRoomKey(activeInvite.invite.id, true) }
          : activeInvite ? { on: !!roomKeysNow[activeInvite.invite.id], quantum: activeQuantum } : undefined}
        />
      {active && contacts[active] && !activeGroup && !activeInvite && <SafetyNumberDialog open={safetyOpen} onOpenChange={setSafetyOpen}
        me={{ account, publicKey: key.publicKey }} partner={{ account: active, publicKey: contacts[active] }} partnerName={nameFor(active)}
        state={verifyState(verifiedKeys, active, contacts[active])}
        onMark={v => { setVerifiedKeys(setVerified(account, active, v ? contacts[active] : null)); if (v) setSafetyOpen(false); }} />}

      <div className={cn('flex flex-1 min-h-0 md:row-start-2', listHidden ? 'md:col-start-1 md:col-span-2' : 'md:col-start-2')}>
      {listHidden && <CryptAvatarRail active={active} setActive={setActive} sections={[
        { id: 'ephemeral', label: 'Ephemeral (Burner) Chats', emoji: '🔥', badge: burner.threads.filter(t => t.status.incoming).length, badgeLabel: 'Ephemeral (Burner) Chat proposals waiting', onReview: () => setListHidden(false),
          items: burner.threads.filter(t => t.status.state.phase === 'active').map(t => ({ id: burnId(t.peer), label: `Ephemeral (Burner) Chat with ${nameFor(t.peer)}`, avatarAccount: t.peer, avatar: shownAvatars[t.peer] })) },
        { id: 'groups', label: 'Groups', emoji: '👥', badge: joinRequests.length, badgeLabel: `${joinRequests.length} pending room requests`, onReview: () => { const r = joinRequests[0]; if (r) reviewJoin(r); }, items: [
          ...inviteViews.filter(v => inviteShown(v) && !hiddenGroups.includes(v.invite.id)).map(v => ({ id: `group:${v.invite.id}`, label: v.name, avatarAccount: v.invite.id, avatar: v.avatar, emoji: v.avatar ? undefined : '👥' })),
          ...groups.filter(g => !hiddenGroups.includes(g.id)).map(g => ({ id: `group:${g.id}`, label: `Group · ${g.members.length} people`, avatarAccount: g.id, emoji: '👥' })),
        ] },
        { id: 'friends', label: 'Friends', emoji: '🤝', badge: friendRequestCount, items: partners.map(p => ({ id: p, label: nameFor(p), avatarAccount: p, avatar: shownAvatars[p] })) },
      ].map(s => ({ ...s, items: s.items.map(it => ({ ...it, unread: burnPeerOf(it.id) ? burnerUnread[burnPeerOf(it.id)!] ?? 0 : unread[it.id] ?? 0, replies: replyUnread[it.id] ?? 0 })) }))} />}
      <section className="flex flex-1 flex-col min-h-0 min-w-0">
        <CryptConnectionNotice onOpenPrivacy={() => setPrivacyOpen(true)} />
        {pq.bannerVisible && !hiddenGuidance.includes('quantum-upgrade') && <QuantumUpgradeBanner onUpgrade={() => setPqUpgradeOpen(true)} onLater={pq.snooze} onNever={() => hideGuidance('quantum-upgrade')} />}
        {pqState && active && <QuantumOfferNotice name={nameFor(active)} incoming={!!pqState.incoming} waiting={!!pqState.outgoing} upgraded={pq.upgraded}
          cost={messageCost(pq.acceptParts)} busy={busy} onAccept={() => void sendQuantumNotice('accept')} onUpgrade={() => setPqUpgradeOpen(true)} />}
        {burnPeer && burnerLive && <BurnerThreadBar name={nameFor(burnPeer)} expiresAt={burnerLive.expiresAt} now={clock} busy={busy}
          onEnd={() => void endBurner(burnPeer, burnerLive.sid, 'Ephemeral (Burner) Chat ended and keys shredded')} />}
        <BurnerStartDialog open={!!burnerStart} onOpenChange={v => { if (!v) setBurnerStart(null); }} peer={burnerStart?.peer ?? null}
          name={burnerStart?.peer ? nameFor(burnerStart.peer) : ''} cost={messageCost(1)} busy={busy}
          onStart={(to, never) => { setBurnerStart(null); if (never) hideGuidance('burner-start'); void startBurner(to); }} />
        {activeInvite && activeQuantum && (() => {
          const plan = shieldPlan(activeInvite.invite.id);
          return plan ? <CryptRoomShieldBar view={plan.view} busy={busy} onUpgrade={() => setPqUpgradeOpen(true)} onAct={() => setPendingShield(activeInvite.invite.id)} /> : null;
        })()}
        {activeInvite && rotateDue[activeInvite.invite.id] && (() => {
          const v = activeInvite, id = v.invite.id;
          const to = v.invite.members.map(m => m.account).filter(a => a !== account && activeModeration?.bans[a] === undefined && !v.left.includes(a));
          const copies = activeQuantum ? to.filter(a => !!memberShieldKey(v.invite, a)).length : to.length;
          return <CryptRoomRotateBar names={rotateDue[id].map(nameFor)} cost={copies ? groupMessageCost(1, copies) : undefined} busy={busy} onRotate={() => void sendRoomKey(id)} />;
        })()}
        {pendingShield && (() => {
          const plan = shieldPlan(pendingShield);
          if (!plan) return null;
          const owner = nameFor(plan.v.invite.creator);
          return <PaidActionDialog busy={busy} cost={plan.view.cost} onConfirm={confirmShield} onClose={() => setPendingShield(null)}
            title={plan.role === 'member' ? `⚛️ Send your shield key to ${owner}` : plan.batch.length ? `⚛️ Shield ${plan.batch.length} member${plan.batch.length === 1 ? '' : 's'}` : '⚛️ Start shielded room key'}
            confirmLabel={plan.role === 'member' ? 'Pay & send' : plan.batch.length ? 'Pay & shield' : 'Pay & start'}
            description={plan.role === 'member'
              ? `Sends ${owner} your Quantum Shield key in ${pq.offerParts} encrypted message parts. Once they approve, they send you the room key under it. Experimental and not independently reviewed.`
              : plan.batch.length ? `Answers ${plan.batch.map(nameFor).join(' and ')} (${pq.acceptParts} message parts each) and sends ${plan.view.hasKey ? 'them the room key' : 'every shielded member a new room key'} under Quantum Shield. Experimental and not independently reviewed.`
              : 'Sends every shielded member a new room key under Quantum Shield, so messages can be sent. Members without a shield link get no key until they send theirs.'} />;
        })()}
        <QuantumUpgradeDialog open={pqUpgradeOpen} onOpenChange={setPqUpgradeOpen}
          onUpgrade={async () => { const r = await pq.upgrade(); pqFileRef.current = r.file; return { backedUp: r.backedUp }; }}
          onDownload={() => { const f = pqFileRef.current ?? lockedFile; if (f) download(privateKeyName(account), f); }} />
        {!active ? (
          <p className="text-sm text-muted-foreground m-auto">💬 Pick or add a contact.</p>
        ) : (
          <>
            {activeInvite && activeInvite.status === 'joined' && <CryptPinnedMessages key={activeInvite.invite.id} pins={pinViews} nameFor={nameFor} canManage={canManagePins} busy={busy} onToggle={setPendingPin} onJump={jumpToPin}
              loading={loading} onLoadOlder={depth < MAX_HISTORY_PAGES ? () => setDepth(d => Math.min(MAX_HISTORY_PAGES, d + 1)) : undefined}
              renderMessage={m => <ChatMessageItem m={m} account={account} keyAvatar={key.avatar} avatars={shownAvatars} contacts={contacts} active={active} activeGroup={null} nameFor={nameFor} openedAt={openedAt} highlighted={false} revealed={myRoomRole !== 'member'} canReveal={myRoomRole !== 'member'} onReply={x => { setReplyingTo({ author: x.from, time: x.time, quote: quoteOf(x.text) }); }} onOpenQuote={setOpenQuote} />} />}
            <Dialog open={!!openQuote} onOpenChange={(o) => { if (!o) setOpenQuote(null); }}>
              <DialogContent className="max-w-lg">
                {openQuote && (() => {
                  const original = thread.find(x => x.from === openQuote.author && x.time === openQuote.time);
                  const quoteHidden = restrictedAt(activeModeration, openQuote.author, openQuote.time) || (!!original?.collapsed && myRoomRole === 'member');
                  const full = original ? (parseReply(original.text)?.body ?? original.text) : null;
                  return <>
                    <DialogHeader>
                      <DialogTitle>↩️ {openQuote.author === account ? 'Your message' : nameFor(openQuote.author)}</DialogTitle>
                      <DialogDescription>{new Date(openQuote.time).toLocaleString()}{original?.txId && <> · <a href={explorerTx(original.txId)} target="_blank" rel="noreferrer" className="font-semibold text-cheese underline underline-offset-2">Tx</a></>}</DialogDescription>
                    </DialogHeader>
                    <CryptMessageBoundary key={`${active}:${openQuote.author}:${openQuote.time}`} inline>
                    <div className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap break-words text-sm">
                      {quoteHidden ? null
                        : full != null ? parseNftMessage(full).map((seg, i) => seg.type === 'nft' ? <CryptNftCard key={i} assetId={seg.assetId} txId={original?.txId} /> : <span key={i} className="block">{seg.text}</span>)
                        : <><span className="block">{openQuote.quote || '…'}</span><span className="mt-2 block text-xs text-muted-foreground">The original message isn't loaded here, so this is the quoted snippet.</span></>}
                    </div>
                    </CryptMessageBoundary>
                  </>;
                })()}
              </DialogContent>
            </Dialog>
            {searchOpen && <div className="flex items-center gap-2 border-b border-border px-4 py-1.5">
                <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <Input autoFocus value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Search this chat…" aria-label="Search this chat"
                  className="h-7 flex-1 text-xs"
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); stepSearch(e.shiftKey ? 1 : -1); } if (e.key === 'Escape') { setSearchOpen(false); setSearchQuery(''); } }} />
                <span className="shrink-0 text-[11px] text-muted-foreground" aria-live="polite">
                  {searchQuery.trim() ? (searchMatches.length ? `${searchMatches.length - Math.min(searchIndex, searchMatches.length - 1)} of ${searchMatches.length}` : 'No matches') : ''}
                </span>
                <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Older match" disabled={!searchMatches.length} onClick={() => stepSearch(-1)}><ChevronUp className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Newer match" disabled={!searchMatches.length} onClick={() => stepSearch(1)}><ChevronDown className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Close search" onClick={() => { setSearchOpen(false); setSearchQuery(''); }}><X className="h-4 w-4" /></Button>
            </div>}
            {(replyNavigation.failed || reactionNavigation.failed) && <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-sm text-muted-foreground">
              <span>Reply navigation paused. Your conversation is still open.</span>
              <Button size="sm" variant="outline" onClick={() => { replyNavigation.retry(); reactionNavigation.retry(); replyNavigation.inspectVisible(); }}>Retry navigation</Button>
            </div>}
            <div className="relative flex min-h-0 flex-1">
            <CryptMessageBoundary key={active}>
            <ol ref={bindList} aria-label="Chat messages" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden space-y-2 p-4"
              onScroll={(e) => { const el = e.currentTarget; nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; replyNavigation.inspectVisible(); if (el.scrollTop < 40 && loaded && !inFlight.current && depth < MAX_HISTORY_PAGES) setDepth(d => Math.min(MAX_HISTORY_PAGES, d + 1)); }}>
              {thread.map((m, i) => (
                <Fragment key={m.key}>
                  {leaveNotices.filter(n => n.time <= m.time && (i === 0 || n.time > thread[i - 1].time)).map(n => <LeavePill key={n.key} name={nameFor(n.from)} account={n.from} />)}
                  {requestPills(m.time, i === 0 ? -Infinity : thread[i - 1].time)}
                  {i === firstNew && firstNew >= 0 && (
                    <li ref={newMarkerRef} aria-hidden className="flex items-center gap-2 py-1">
                      <span className="h-px flex-1 bg-border" />
                      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">New messages</span>
                      <span className="h-px flex-1 bg-border" />
                    </li>
                  )}
                  <CryptMessageBoundary row>
                  <ChatMessageItem m={m} account={account} delivery={m.from === account && m.txId ? (m.time < clock - DELIVERY_SETTLED_MS ? 'permanent' : deliveryState(m.time, libTime)) : undefined} keyAvatar={key?.avatar} avatars={shownAvatars}
                    contacts={contacts} active={active} activeGroup={activeGroup} nameFor={nameFor} trust={!!(activeGroup || activeInvite)}
                    highlighted={replyNavigation.highlighted.has(m.key)} reactionHighlighted={reactionNavigation.highlighted === m.key}
                    pin={pinAction(m)} pinHighlighted={pinFocus === m.key}
                    reactions={pillsByTarget.get(targetRef(m.from, m.time))}
                    onReact={reactionOpen(threadReactions, account, targetRef(m.from, m.time), clock) && !busy && !roomRestricted && (!activeInvite || activeInvite.status === 'joined') && !m.missing ? (emoji) => void sendReaction(m, emoji) : undefined}
                    searchHit={searchMatchSet.has(m.key) ? (currentMatch === m.key ? 'current' : 'match') : undefined} reportHighlighted={reportFocus === m.key} report={reportAction(m)}
                    editable={canEdit(m, account, clock) && !busy && !roomRestricted && (!activeInvite || activeInvite.status === 'joined')} onEdit={beginEdit}
                    onReply={(x) => { setEditingMessage(null); setReplyingTo({ author: x.from, time: x.time, quote: quoteOf(x.text) }); setTimeout(() => composerRef.current?.focus(), 0); }}
                    canReveal={myRoomRole !== 'member'} revealed={revealed.has(m.key)} onReveal={() => setRevealed(s => new Set(s).add(m.key))}
                    onCollapse={collapseTarget(m) && activeInvite ? () => setPendingModeration({ id: activeInvite.invite.id, member: m.from, action: 'collapse', target: collapseTarget(m)! }) : undefined}
                    badges={activeInvite ? { owner: m.from === activeInvite.invite.creator, admin: m.from !== activeInvite.invite.creator && !!moderation[activeInvite.invite.id]?.admins.includes(m.from), founder: founderBadges(moderation[activeInvite.invite.id], activeInvite.invite, listedIds.has(activeInvite.invite.id)).includes(m.from) } : undefined}
                    friend={friendAction(m)} onOpenProfile={setProfileOf} {...authorModeration(m)} onOpenQuote={setOpenQuote} openedAt={acceptedRequestMessages.current.has(m.key) ? { current: Infinity } : openedAt} />
                  </CryptMessageBoundary>
                </Fragment>
              ))}
              {leaveNotices.filter(n => !thread.length || n.time > thread[thread.length - 1].time).map(n => <LeavePill key={n.key} name={nameFor(n.from)} account={n.from} />)}
              {requestPills(Infinity, thread.length ? thread[thread.length - 1].time : -Infinity)}
              {!thread.length && <li className="text-sm text-muted-foreground">{activeGroup || activeInvite ? 'No group messages yet.' : `No messages with ${nameFor(active)} yet.`}</li>}
              <li ref={endRef} aria-hidden />
            </ol>
            </CryptMessageBoundary>
            {pendingReports.length > 0 && <Button size="icon" title="Jump to the earliest reported message"
              aria-label={`Jump to reported message (${pendingReports.length} remaining)`}
              onClick={jumpToReport}
              className={cn('absolute right-4 h-12 w-12 rounded-full bg-report text-report-foreground hover:bg-report/90 font-bold text-sm ring-2 ring-background',
                ['bottom-3', 'bottom-[4.5rem]', 'bottom-[8.25rem]'][(replyNavigation.pending.length > 0 ? 1 : 0) + (reactionNavigation.pending.length > 0 ? 1 : 0)])}>
              🚩{pendingReports.length > 99 ? '99+' : pendingReports.length}
            </Button>}
            {replyNavigation.pending.length > 0 && <Button size="icon" title="Jump to your earliest unseen reply or mention"
              aria-label={`Jump to earliest unseen reply or mention (${replyNavigation.pending.length} remaining)`}
              onClick={replyNavigation.jump}
              className={cn('absolute right-4 h-12 w-12 rounded-full bg-reply text-reply-foreground hover:bg-reply/90 font-bold text-sm ring-2 ring-background', reactionNavigation.pending.length > 0 ? 'bottom-[4.5rem]' : 'bottom-3')}>
              @{replyNavigation.pending.length > 99 ? '99+' : replyNavigation.pending.length}
            </Button>}
            {reactionNavigation.pending.length > 0 && <Button size="icon" title="Jump to your earliest message with an unseen reaction"
              aria-label={`Jump to your message with new reactions (${reactionNavigation.pending.length} remaining)`}
              onClick={reactionNavigation.jump}
              className="absolute bottom-3 right-4 h-12 w-12 flex-col gap-0 rounded-full bg-cheese text-primary-foreground hover:bg-cheese/90 font-bold text-xs leading-none ring-2 ring-background">
              <span aria-hidden className="text-base">🧀</span>{reactionNavigation.pending.length > 99 ? '99+' : reactionNavigation.pending.length}
            </Button>}
            </div>
            {roomRestricted ? <p className="text-sm text-muted-foreground p-4 border-t border-border">{roomBanned ? 'You were removed from this room.' : `Muted until ${new Date(roomMutedUntil).toLocaleString()}. Messages sent during the mute remain hidden.`}</p> : activeInvite?.status === 'invited' ? (
              <div className="space-y-2 p-4 border-t border-border text-sm">
                <p>✉️ <span className="font-semibold">{nameFor(activeInvite.invite.creator)}</span> invited you to <span className="font-semibold">{activeInvite.name}</span> with {activeInvite.invite.members.length - 1} other{activeInvite.invite.members.length > 2 ? 's' : ''}.</p>
                {requestNotes[activeInvite.invite.id] && <p className="italic break-words">“{requestNotes[activeInvite.invite.id]}”</p>}
                <p className="text-xs text-muted-foreground">Joining tells the other members in encrypted messages. Declining sends nothing.</p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" className="bg-cheese text-primary-foreground hover:bg-cheese/90" onClick={() => setPendingNotice({ kind: 'joined', id: activeInvite.invite.id })}>Join</Button>
                  <Button size="sm" variant="outline" onClick={() => declineInvite(activeInvite.invite.id, false)}>Decline</Button>
                  <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => { if (window.confirm(`Decline and block ${activeInvite.invite.creator}? Their messages will be hidden on this device.`)) declineInvite(activeInvite.invite.id, true); }}>Decline and block</Button>
                </div>
              </div>
            ) : activeInvite && !recipients.length ? (
              <p className="text-sm text-muted-foreground p-4 border-t border-border">Nobody else has joined yet. You can send messages once someone joins.</p>
            ) : shieldBlocked ? (
              <p className="text-sm text-muted-foreground p-4 border-t border-border">⚛️ This room requires Quantum Shield (experimental). You can send messages once the shielded room key reaches you; see the notice above the chat.</p>
            ) : missingKeys.length ? (
              <p className="text-sm text-muted-foreground p-4 border-t border-border">Public keys needed: {missingKeys.join(', ')}. Add them by name or load their public files.</p>
            ) : (<>
              <CryptComposer account={account} active={burnPeer ?? active} activeGroup={activeGroup} activeInvite={activeInvite} nameFor={nameFor} mentionable={recipients}
                replyingTo={replyingTo} setReplyingTo={setReplyingTo} composerRef={composerRef} text={text} setText={setText}
                tooLong={tooLong} bytes={bytes} maxBytes={maxBytes} parts={parts} copies={copies} fillerParts={fillerParts} measureDraft={measureDraft}
                setAttachingNft={setAttachingNft} busy={busy} listHidden={listHidden} agreed={agreed} setAgreed={setAgreed}
                totalCost={totalCost} send={() => void send()}
                editing={!!editingMessage} cancelEdit={cancelEdit} editExpired={!!editingMessage && !canEdit(editingMessage, account, clock)}
                walletOnly={!!burnPeer}
                instantReady={!burnPeer && instant.ready} openInstant={!burnPeer && (sponsorUnits > 0 || instant.ready || !!instant.status?.exists) ? () => setInstantOpen(true) : undefined}
                instantSlot={<>
                  {!burnPeer && (sponsorUnits > 0 || instant.ready || !!instant.status?.exists) && <>
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setInstantOpen(true)}
                    title={instant.ready ? 'Instant Messaging is on' : 'Send free messages without Anchor popups'}>
                    {instant.ready ? '⚡ Instant' : '⚡ Go instant'}
                  </Button>
                  <CryptInstantDialog open={instantOpen} onOpenChange={setInstantOpen} account={account} ready={instant.ready} status={instant.status}
                    quoteRam={instant.quoteRam} enable={instant.enable} revoke={instant.revoke}
                    currentKey={instant.key?.privateKey ?? null} idleLimit={instant.idleLimit} setIdleLimit={instant.setIdleLimit} />
                  </>}
                </>} />
            </>)}
          </>
        )}
      </section>
      </div>
    </div>
    </CryptTrustContext.Provider>
  );
}

export default CheeseCrypt;

/** Optional one-line note sent encrypted with a join request, acceptance or decline. */
function JoinNoteField({ value, onChange, disabled, placeholder }: { value: string; onChange: (v: string) => void; disabled: boolean; placeholder: string }) {
  return <div className="space-y-1">
    <label htmlFor="crypt-join-note" className="text-xs font-medium">Note (optional)</label>
    <Input id="crypt-join-note" value={value} maxLength={JOIN_NOTE_MAX} disabled={disabled} placeholder={placeholder}
      onChange={e => onChange(e.target.value.replace(/\p{Cc}+/gu, ' '))} />
    <p className="text-[10px] text-muted-foreground">Encrypted, only they can read it · {[...value.trim()].length}/{JOIN_NOTE_MAX}</p>
  </div>;
}

/** Owner-only system line: a member left the group. */
function LeavePill({ name, account }: { name: string; account: string }) {
  return <li className="flex justify-center py-1"><span className="rounded-full border border-border bg-muted px-3 py-1 text-xs text-muted-foreground">🚪 {name}{name !== account ? ` (${account})` : ''} left the group</span></li>;
}
