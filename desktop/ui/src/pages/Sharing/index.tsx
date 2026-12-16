import { useState } from 'react'
import { useTranslation } from 'react-i18next'

type SubTab = 'market' | 'karma' | 'seeding'

const LEADERBOARD = [
  { rank: 1,  node: 'alpha-node-7f2a', karma: 48200, ratio: 4.8, status: 'online' },
  { rank: 2,  node: 'beta-node-3c1e',  karma: 31500, ratio: 3.2, status: 'online' },
  { rank: 3,  node: 'gamma-node-9b4d', karma: 27800, ratio: 2.9, status: 'online' },
  { rank: 4,  node: 'delta-node-5a8f', karma: 19200, ratio: 2.1, status: 'idle'   },
  { rank: 5,  node: 'local',            karma: 12400, ratio: 1.6, status: 'online', isMe: true },
]

const KARMA_LEDGER = [
  { date: '2026-04-23', type: 'earn', amount: +340, descKey: 'sharing.ledgerEarn', node: 'beta-node', tokens: '4.2k' },
  { date: '2026-04-22', type: 'earn', amount: +280, descKey: 'sharing.ledgerEarn', node: 'gamma-node', tokens: '3.5k' },
  { date: '2026-04-22', type: 'spend', amount: -120, descKey: 'sharing.ledgerSpend', node: 'alpha-node', tokens: '1.8k' },
  { date: '2026-04-21', type: 'earn', amount: +510, descKey: 'sharing.ledgerEarn', node: 'delta-node', tokens: '6.1k' },
]

export default function Sharing() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<SubTab>('market')
  const [seedingOn, setSeedingOn] = useState(false)

  const TABS: { id: SubTab; label: string }[] = [
    { id: 'market', label: t('sharing.market') },
    { id: 'karma',  label: t('sharing.karmaDetails') },
    { id: 'seeding', label: t('sharing.seedingPlan') },
  ]

  const stats = [
    { label: t('sharing.globalKarma'), value: '12,400', color: '#6dfe9c' },
    { label: t('sharing.sharingRatio'), value: '1.6×', color: '#64a8fe' },
    { label: t('sharing.networkRank'), value: t('sharing.topPercent', { percent: '8%' }), color: '#ffbd2e' },
  ]

  return (
    <div style={{ maxWidth: 1200, margin: '0 auto', padding: '0 24px 40px' }}>

      {/* Header */}
      <div className="page-heading">
        <h1>
          {t('sharing.title')}
        </h1>
        <p>{t('sharing.subtitle')}</p>
      </div>

      {/* Stats row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 12, marginBottom: 20 }}>
        {stats.map((s) => (
          <div key={s.label} style={{ background: '#1a191b', borderRadius: 10, padding: '16px 20px', border: '1px solid rgba(72,72,73,0.15)' }}>
            <div style={{ fontFamily: 'var(--font-headline)', fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.12em', color: '#484849', marginBottom: 8 }}>{s.label}</div>
            <div style={{ fontFamily: 'var(--font-headline)', fontSize: 28, fontWeight: 700, color: s.color }}>{s.value}</div>
          </div>
        ))}
      </div>

      {/* Tab bar */}
      <div style={{ display: 'flex', gap: 4, background: '#1a191b', borderRadius: 8, padding: 4, marginBottom: 20, width: 'fit-content' }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              padding: '7px 16px', borderRadius: 6, cursor: 'pointer',
              background: tab === t.id ? '#2c2c2d' : 'transparent',
              border: 'none',
              color: tab === t.id ? '#6dfe9c' : '#adaaab',
              fontFamily: 'var(--font-headline)', fontSize: 11, fontWeight: 700,
              textTransform: 'uppercase', letterSpacing: '0.06em', transition: 'all 0.15s',
            }}
          >{t.label}</button>
        ))}
      </div>

      {/* Market tab */}
      {tab === 'market' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ background: '#1a191b', borderRadius: 12, border: '1px solid rgba(72,72,73,0.15)', overflow: 'hidden' }}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid rgba(72,72,73,0.1)', fontFamily: 'var(--font-headline)', fontSize: 13, fontWeight: 700, color: '#fff' }}>{t('sharing.p2pOverview')}</div>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  {[t('sharing.rank'), t('sharing.node'), t('sharing.karma'), t('sharing.shareRatio'), t('sharing.status')].map((h) => (
                    <th key={h} style={{ padding: '10px 20px', textAlign: 'left', fontFamily: 'var(--font-headline)', fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#484849', borderBottom: '1px solid rgba(72,72,73,0.1)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {LEADERBOARD.map((row) => (
                  <tr key={row.rank} style={{ background: row.isMe ? 'rgba(109,254,156,0.03)' : 'transparent' }}>
                    <td style={{ padding: '12px 20px', fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, color: row.rank <= 3 ? '#ffbd2e' : '#adaaab' }}>#{row.rank}</td>
                    <td style={{ padding: '12px 20px' }}>
                      <span style={{ fontFamily: 'var(--font-headline)', fontSize: 12, color: row.isMe ? '#6dfe9c' : '#fff' }}>
                        {row.isMe ? t('sharing.localNode') : row.node} {row.isMe && <span style={{ fontSize: 9, color: '#6dfe9c', marginLeft: 4 }}>{t('sharing.you')}</span>}
                      </span>
                    </td>
                    <td style={{ padding: '12px 20px', fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, color: '#fff' }}>{row.karma.toLocaleString()}</td>
                    <td style={{ padding: '12px 20px', fontFamily: 'var(--font-headline)', fontSize: 12, color: '#adaaab' }}>{row.ratio}×</td>
                    <td style={{ padding: '12px 20px' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 8px', borderRadius: 99, background: row.status === 'online' ? 'rgba(109,254,156,0.1)' : 'rgba(72,72,73,0.15)', color: row.status === 'online' ? '#6dfe9c' : '#adaaab', fontFamily: 'var(--font-headline)', fontSize: 9, fontWeight: 700 }}>
                        <span style={{ width: 5, height: 5, borderRadius: '50%', background: row.status === 'online' ? '#6dfe9c' : '#484849' }} />
                        {row.status === 'online' ? t('sharing.online') : t('sharing.idle')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Karma tab */}
      {tab === 'karma' && (
        <div style={{ background: '#1a191b', borderRadius: 12, border: '1px solid rgba(72,72,73,0.15)', overflow: 'hidden' }}>
          <div style={{ padding: '16px 20px', borderBottom: '1px solid rgba(72,72,73,0.1)', fontFamily: 'var(--font-headline)', fontSize: 13, fontWeight: 700, color: '#fff' }}>{t('sharing.karmaLedger')}</div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {KARMA_LEDGER.map((item, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '14px 20px', borderBottom: i < KARMA_LEDGER.length - 1 ? '1px solid rgba(72,72,73,0.08)' : 'none' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ width: 32, height: 32, borderRadius: 8, background: item.type === 'earn' ? 'rgba(109,254,156,0.08)' : 'rgba(255,113,108,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <span className="material-symbols-outlined" style={{ fontSize: 16, color: item.type === 'earn' ? '#6dfe9c' : '#ff716c' }}>
                      {item.type === 'earn' ? 'arrow_downward' : 'arrow_upward'}
                    </span>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: '#fff', marginBottom: 2 }}>{t(item.descKey, { node: item.node, tokens: item.tokens })}</div>
                    <div style={{ fontFamily: 'var(--font-headline)', fontSize: 10, color: '#484849' }}>{item.date}</div>
                  </div>
                </div>
                <div style={{ fontFamily: 'var(--font-headline)', fontSize: 14, fontWeight: 700, color: item.type === 'earn' ? '#6dfe9c' : '#ff716c', flexShrink: 0 }}>
                  {item.amount > 0 ? '+' : ''}{item.amount}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Seeding tab */}
      {tab === 'seeding' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ background: '#1a191b', borderRadius: 10, padding: 18, border: '1px solid rgba(72,72,73,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontFamily: 'var(--font-headline)', fontSize: 13, fontWeight: 700, color: '#fff' }}>{t('sharing.seedingMode')}</div>
              <div style={{ fontSize: 12, color: '#adaaab', marginTop: 4 }}>{t('sharing.seedingModeDesc')}</div>
            </div>
            <div onClick={() => setSeedingOn((v) => !v)} style={{ width: 44, height: 24, borderRadius: 99, background: seedingOn ? '#6dfe9c' : '#262627', cursor: 'pointer', position: 'relative', transition: 'background 0.2s' }}>
              <div style={{ position: 'absolute', top: 4, left: seedingOn ? 22 : 4, width: 16, height: 16, borderRadius: '50%', background: seedingOn ? '#005f2e' : '#adaaab', transition: 'left 0.2s' }} />
            </div>
          </div>
          <div style={{ background: '#1a191b', borderRadius: 12, border: '1px solid rgba(72,72,73,0.15)', overflow: 'hidden' }}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid rgba(72,72,73,0.1)', fontFamily: 'var(--font-headline)', fontSize: 13, fontWeight: 700, color: '#fff' }}>{t('sharing.seedingMatrix')}</div>
            <div style={{ padding: 40, textAlign: 'center' }}>
              <span className="material-symbols-outlined" style={{ fontSize: 40, color: '#484849', display: 'block', marginBottom: 12 }}>table_rows</span>
              <div style={{ color: '#adaaab', fontSize: 13 }}>{t('sharing.noSeedingInstances')}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
