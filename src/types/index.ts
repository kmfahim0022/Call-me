export type TabId = 'home' | 'chats' | 'contacts' | 'calls' | 'transcript' | 'settings' | 'admin';

export type PresenceStatus = 'online' | 'offline' | 'busy' | 'dnd';

export type CallState =
  | 'idle'
  | 'calling'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'busy'
  | 'rejected'
  | 'missed'
  | 'ended'
  | 'failed';

export type NetworkQuality = 'excellent' | 'good' | 'weak' | 'reconnecting' | 'unavailable';

export type TranscriptLanguage = 'auto' | 'en' | 'bn';

export interface UserSettings {
  theme: 'dark' | 'light';
  language: 'en' | 'bn';
  // Audio
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  preferredInputId: string;
  preferredOutputId: string;
  ringtone: 'classic' | 'minimal' | 'pulse';
  adaptiveBitrate: boolean;
  // Transcription
  transcriptEnabledByDefault: boolean;
  transcriptLanguage: TranscriptLanguage;
  translationMode: boolean;
  translationTarget: 'en' | 'bn';
  autoSaveTranscript: boolean;
  // Notifications
  callNotifications: boolean;
  messageNotifications: boolean;
  notificationSound: boolean;
  muteAllNotifications: boolean;
  dndMode: boolean;
  // Privacy & Chat
  searchable: boolean;
  showLastSeen: boolean;
  readReceipts: boolean;
  chatWallpaper: 'obsidian' | 'carbon' | 'slate' | 'crimson-subtle';
  chatTextSize: 'sm' | 'md' | 'lg';
  mediaAutoDownload: 'always' | 'wifi' | 'never';
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  theme: 'dark',
  language: 'en',
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  preferredInputId: 'default',
  preferredOutputId: 'default',
  ringtone: 'classic',
  adaptiveBitrate: true,
  transcriptEnabledByDefault: false,
  transcriptLanguage: 'auto',
  translationMode: false,
  translationTarget: 'en',
  autoSaveTranscript: true,
  callNotifications: true,
  messageNotifications: true,
  notificationSound: true,
  muteAllNotifications: false,
  dndMode: false,
  searchable: true,
  showLastSeen: true,
  readReceipts: true,
  chatWallpaper: 'obsidian',
  chatTextSize: 'md',
  mediaAutoDownload: 'wifi',
};

export interface PublicProfile {
  uid: string;
  afxId: string;
  username: string;
  displayName: string;
  photoURL: string;
  bio: string;
  status: PresenceStatus;
  searchable: boolean;
  showLastSeen: boolean;
  lastSeen?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserAccount {
  uid: string;
  email: string;
  afxId: string;
  username: string;
  displayName: string;
  photoURL: string;
  settings: UserSettings;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Contact {
  contactUid: string;
  afxId: string;
  displayName: string;
  username: string;
  photoURL: string;
  isFavorite: boolean;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BlockedUser {
  blockedUid: string;
  afxId: string;
  displayName: string;
  reason: string;
  createdAt?: unknown;
}

export type CallRecordStatus = 'completed' | 'missed' | 'rejected' | 'failed' | 'cancelled' | 'busy';

export interface CallRecord {
  id: string;
  callId: string;
  peerUid: string;
  peerName: string;
  peerAfxId: string;
  peerPhoto: string;
  direction: 'incoming' | 'outgoing';
  status: CallRecordStatus;
  durationSec: number;
  quality: 'excellent' | 'good' | 'weak' | 'unavailable';
  createdAt?: unknown;
}

export interface TranscriptEntry {
  id: string;
  speakerId: string;
  speakerName: string;
  isLocal: boolean;
  text: string;
  translatedText?: string;
  isFinal: boolean;
  lang: string;
  offsetSec: number;
  timestamp: number;
}

export interface SavedTranscript {
  id: string;
  transcriptId: string;
  callId: string;
  peerName: string;
  peerAfxId: string;
  language: TranscriptLanguage;
  contentText: string;
  entryCount: number;
  durationSec: number;
  consentVerified: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CallSession {
  callId: string;
  callerId: string;
  callerName: string;
  callerAfxId: string;
  callerPhoto: string;
  calleeId: string;
  calleeName: string;
  calleeAfxId: string;
  calleePhoto: string;
  status: Exclude<CallState, 'idle'>;
  offer?: { type: string; sdp: string } | null;
  answer?: { type: string; sdp: string } | null;
  transcriptConsentCaller: boolean;
  transcriptConsentCallee: boolean;
  transcriptActive: boolean;
  conversationId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CallStatsMetrics {
  rttMs: number;
  packetLossPct: number;
  jitterMs: number;
  bitrateKbps: number;
  codec: string;
  networkType: string;
  quality: NetworkQuality;
}

export interface ParticipantMeta {
  name: string;
  afxId: string;
  photo: string;
  username: string;
}

export interface Conversation {
  conversationId: string;
  participantA: string;
  participantB: string;
  participantIds: string[];
  participantMeta: Record<string, ParticipantMeta>;
  lastMessageText: string;
  lastMessageType: ChatMessageType | '';
  lastMessageSenderId: string;
  lastMessageAt?: unknown;
  unreadCountA: number;
  unreadCountB: number;
  typingA: boolean;
  typingB: boolean;
  pinnedByA: boolean;
  pinnedByB: boolean;
  archivedByA: boolean;
  archivedByB: boolean;
  mutedByA: boolean;
  mutedByB: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ChatMessageType =
  | 'text'
  | 'emoji'
  | 'image'
  | 'video'
  | 'audio'
  | 'voice'
  | 'document'
  | 'contact'
  | 'profile'
  | 'call_event';

export interface ReplyReference {
  messageId: string;
  senderId: string;
  senderName: string;
  snippet: string;
}

export interface CallEventPayload {
  callId: string;
  status: CallRecordStatus;
  durationSec: number;
  direction: 'incoming' | 'outgoing';
}

export interface SharedProfilePayload {
  uid: string;
  afxId: string;
  displayName: string;
  username: string;
  photoURL: string;
}

export interface ChatMessage {
  messageId: string;
  senderId: string;
  messageType: ChatMessageType;
  content: string;
  mediaUrl?: string;
  mediaName?: string;
  mediaSize?: number;
  mediaDurationSec?: number;
  sharedProfile?: SharedProfilePayload;
  callEvent?: CallEventPayload;
  replyTo?: ReplyReference;
  reactions?: Record<string, string[]>;
  deliveryStatus: 'sent' | 'delivered' | 'read';
  isEdited: boolean;
  isDeleted: boolean;
  forwardedFrom?: string;
  createdAt?: unknown;
  editedAt?: unknown;
  readAt?: unknown;
  pendingOffline?: boolean;
}

export interface AbuseReport {
  id: string;
  reportId: string;
  reporterId: string;
  reportedUid: string;
  reportedAfxId: string;
  category: 'spam' | 'harassment' | 'impersonation' | 'other';
  reason: string;
  status: 'open' | 'reviewed' | 'resolved' | 'dismissed';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ServiceConfig {
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  maxUploadMb: number;
  announcement: string;
  updatedAt?: unknown;
  updatedBy: string;
}
