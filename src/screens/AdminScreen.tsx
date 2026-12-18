import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Flag,
  RefreshCw,
  Server,
  ShieldAlert,
  Users,
} from 'lucide-react';
import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../services/firebase/config';
import { AbuseReport, ServiceConfig } from '../types';
import { formatFullDateTime } from '../utils/format';

interface HealthPayload {
  status: string;
  timestamp: string;
  webrtcMode?: string;
  aiTranslationConfigured: boolean;
}

export const AdminScreen: React.FC = () => {
  const { firebaseUser, isAdmin } = useAuth();
  const uid = firebaseUser?.uid || '';

  const [loading, setLoading] = useState(true);
  const [userCount, setUserCount] = useState(0);
  const [reports, setReports] = useState<AbuseReport[]>([]);
  const [telemetry, setTelemetry] = useState({
    connected: 0,
    failed: 0,
    reconnected: 0,
  });
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [config, setConfig] = useState<ServiceConfig>({
    maintenanceMode: false,
    allowNewRegistrations: true,
    maxUploadMb: 15,
    announcement: '',
    updatedBy: uid,
  });
  const [savingConfig, setSavingConfig] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAdminData = async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const [usersCountSnap, reportsSnap, telemetrySnap, configSnap, healthRes] =
        await Promise.all([
          getCountFromServer(collection(db, 'publicProfiles')),
          getDocs(query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(50))),
          getDocs(query(collection(db, 'telemetryEvents'), orderBy('createdAt', 'desc'), limit(200))),
          getDoc(doc(db, 'serviceConfig', 'global')),
          fetch('/api/health').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        ]);

      setUserCount(usersCountSnap.data().count);
      setReports(reportsSnap.docs.map((d) => ({ ...(d.data() as AbuseReport), id: d.id })));

      let connected = 0;
      let failed = 0;
      let reconnected = 0;
      telemetrySnap.forEach((d) => {
        const t = d.data().eventType;
        if (t === 'call_connected') connected += 1;
        else if (t === 'call_failed') failed += 1;
        else if (t === 'reconnect_success') reconnected += 1;
      });
      setTelemetry({ connected, failed, reconnected });

      if (configSnap.exists()) {
        setConfig(configSnap.data() as ServiceConfig);
      }
      if (healthRes) setHealth(healthRes as HealthPayload);
    } catch (err) {
      console.error('Admin load error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAdminData();
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-8 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-red-500 mx-auto" />
        <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
          Administrator Access Required
        </h2>
        <p className="text-xs text-zinc-500">
          Administrative tools are strictly isolated from standard user accounts.
        </p>
      </div>
    );
  }

  const updateReportStatus = async (reportId: string, status: AbuseReport['status']) => {
    await updateDoc(doc(db, 'reports', reportId), {
      status,
      updatedAt: serverTimestamp(),
    });
    setReports((prev) => prev.map((r) => (r.id === reportId ? { ...r, status } : r)));
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setNotice(null);
    try {
      await setDoc(doc(db, 'serviceConfig', 'global'), {
        maintenanceMode: Boolean(config.maintenanceMode),
        allowNewRegistrations: Boolean(config.allowNewRegistrations),
        maxUploadMb: Math.max(1, Math.min(50, Number(config.maxUploadMb) || 15)),
        announcement: (config.announcement || '').slice(0, 300),
        updatedAt: serverTimestamp(),
        updatedBy: uid,
      });
      setNotice('Global service configuration updated.');
    } finally {
      setSavingConfig(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-900 dark:text-white">
            AFX Tech Admin Console
          </h1>
          <p className="text-xs text-zinc-500">
            Service reliability, aggregate call counts, abuse moderation, and platform config. Private calls, messages, and transcripts are cryptographically and rule-isolated from admin access.
          </p>
        </div>
        <button
          onClick={() => void loadAdminData()}
          disabled={loading}
          className="min-h-[40px] px-4 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-xs font-semibold inline-flex items-center gap-2"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Metrics</span>
        </button>
      </div>

      {/* Aggregate KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-4 space-y-1">
          <p className="text-xs text-zinc-500 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" /> Registered Users
          </p>
          <p className="font-mono text-2xl font-bold text-zinc-900 dark:text-white tabular-nums">
            {userCount}
          </p>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-4 space-y-1">
          <p className="text-xs text-zinc-500 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-emerald-500" /> Connected Calls
          </p>
          <p className="font-mono text-2xl font-bold text-zinc-900 dark:text-white tabular-nums">
            {telemetry.connected}
          </p>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-4 space-y-1">
          <p className="text-xs text-zinc-500 flex items-center gap-1.5">
            <Server className="w-3.5 h-3.5 text-amber-500" /> Connection Failures
          </p>
          <p className="font-mono text-2xl font-bold text-zinc-900 dark:text-white tabular-nums">
            {telemetry.failed}
          </p>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-4 space-y-1">
          <p className="text-xs text-zinc-500 flex items-center gap-1.5">
            <Flag className="w-3.5 h-3.5 text-red-500" /> Open Abuse Reports
          </p>
          <p className="font-mono text-2xl font-bold text-zinc-900 dark:text-white tabular-nums">
            {reports.filter((r) => r.status === 'open').length}
          </p>
        </div>
      </div>

      {/* Infrastructure Availability */}
      {health && (
        <div className="rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-5 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="space-y-1">
            <p className="font-display text-sm font-bold text-zinc-900 dark:text-white">
              Backend Service Availability
            </p>
            <p className="text-zinc-500 font-mono">
              API: {health.status.toUpperCase()} · WebRTC: Public STUN (P2P) · Reconnected:{' '}
              {telemetry.reconnected} · Translation Engine:{' '}
              {health.aiTranslationConfigured ? 'Active' : 'Offline'}
            </p>
          </div>
          <span className="font-mono text-zinc-500">{new Date(health.timestamp).toLocaleTimeString()}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Abuse Reports Moderation */}
        <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200 dark:border-white/10">
            <h2 className="font-display text-base font-bold text-zinc-900 dark:text-white">
              Abuse &amp; Spam Reports
            </h2>
          </div>
          <div className="divide-y divide-zinc-100 dark:divide-white/5 max-h-[420px] overflow-y-auto">
            {reports.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500">No abuse reports submitted.</div>
            ) : (
              reports.map((rep) => (
                <div key={rep.id} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-zinc-900 dark:text-white">
                      Reported: <span className="font-mono">{rep.reportedAfxId || rep.reportedUid}</span>
                    </p>
                    <span className="text-xs font-mono uppercase text-zinc-500">{rep.status}</span>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-300">
                    Category: <strong className="capitalize">{rep.category}</strong> · {rep.reason}
                  </p>
                  <p className="text-[11px] font-mono text-zinc-500">
                    {formatFullDateTime(rep.createdAt)}
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    {(['reviewed', 'resolved', 'dismissed'] as const).map((st) => (
                      <button
                        key={st}
                        onClick={() => void updateReportStatus(rep.id, st)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize border transition-colors ${
                          rep.status === st
                            ? 'bg-red-600 text-white border-red-600'
                            : 'border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/5'
                        }`}
                      >
                        Mark {st}
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Service Configuration */}
        <form
          onSubmit={handleSaveConfig}
          className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200 dark:border-white/10 p-5 space-y-4"
        >
          <h2 className="font-display text-base font-bold text-zinc-900 dark:text-white">
            Service Configuration
          </h2>
          {notice && (
            <div className="rounded-xl bg-emerald-600/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-500 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          <label className="flex items-center justify-between gap-3 text-sm text-zinc-800 dark:text-zinc-200">
            <span>Maintenance Mode</span>
            <input
              type="checkbox"
              checked={config.maintenanceMode}
              onChange={(e) => setConfig({ ...config, maintenanceMode: e.target.checked })}
              className="w-4 h-4 accent-red-600"
            />
          </label>

          <label className="flex items-center justify-between gap-3 text-sm text-zinc-800 dark:text-zinc-200">
            <span>Allow New Registrations</span>
            <input
              type="checkbox"
              checked={config.allowNewRegistrations}
              onChange={(e) => setConfig({ ...config, allowNewRegistrations: e.target.checked })}
              className="w-4 h-4 accent-red-600"
            />
          </label>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-500">Max Chat Upload Size (MB)</label>
            <input
              type="number"
              min={1}
              max={50}
              value={config.maxUploadMb}
              onChange={(e) => setConfig({ ...config, maxUploadMb: Number(e.target.value) })}
              className="w-full min-h-[40px] rounded-xl bg-zinc-100 dark:bg-[#18181F] px-3 text-sm font-mono text-zinc-900 dark:text-white"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-500">Platform Announcement (Optional)</label>
            <textarea
              rows={3}
              maxLength={300}
              value={config.announcement}
              onChange={(e) => setConfig({ ...config, announcement: e.target.value })}
              placeholder="Optional maintenance or service notice..."
              className="w-full rounded-xl bg-zinc-100 dark:bg-[#18181F] p-3 text-xs text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-red-500"
            />
          </div>

          <button
            type="submit"
            disabled={savingConfig}
            className="w-full min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold disabled:opacity-50"
          >
            {savingConfig ? 'Saving...' : 'Update Service Config'}
          </button>
        </form>
      </div>
    </div>
  );
};
