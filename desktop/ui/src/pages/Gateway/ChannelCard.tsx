import { presetForChannel } from '../../lib/providerCatalog'
import type { Channel } from '../../stores/gatewayStore'
import { ProviderIcon } from '../../components/icons/ProviderIcons'
import { useTranslation } from 'react-i18next'

interface Props {
  channel: Channel
  onEdit: (id: number) => void
  onDelete: (id: number) => void
}

const vendorTone: Record<string, string> = {
  OpenAI: 'green',
  Anthropic: 'sand',
  Google: 'lilac',
  Local: 'blue',
  Cursor: 'blue',
  Windsurf: 'teal',
  Cline: 'slate',
}

function resolveProviderId(ch: Channel) {
  const preset = presetForChannel(ch)
  if (preset) return preset.id
  const text = [ch.name, ch.vendorType, ch.baseUrl, ...(ch.models || [])].join(' ').toLowerCase()
  if (text.includes('anthropic') || text.includes('claude')) return 'anthropic'
  if (text.includes('gemini') || text.includes('google')) return 'google'
  if (text.includes('azure')) return 'azure'
  if (text.includes('minimax')) return 'minimax'
  if (text.includes('glm') || text.includes('智谱')) return 'glm'
  if (text.includes('deepseek')) return 'deepseek'
  if (text.includes('moonshot') || text.includes('kimi') || text.includes('月之暗面')) return 'moonshot'
  if (text.includes('local') || text.includes('ollama') || text.includes('vllm') || text.includes('本地')) return 'local'
  if (text.includes('openai') || ch.vendorType === 'OpenAI') return 'openai'
  return 'tokennet'
}

type QuotaDisplay = {
  title: string
  used: number
  limit: number
  unitLabel: string
  valueText: string
  progressText: string
  progress: number
}

function StatusBadge({ status, errorMsg }: { status: Channel['status']; errorMsg?: string }) {
  const { t } = useTranslation()
  const label = status === 'ACTIVE' ? t('channelCard.statusActive') : status === 'ERROR' ? errorMsg || t('channelCard.statusQuotaLow') : t('channelCard.statusInactive')
  return (
    <span className={`gateway-status-badge is-${status.toLowerCase()}`}>
      <i />
      {label}
    </span>
  )
}

const hasText = (value: string, words: string[]) => words.some((word) => value.includes(word))

function formatCompactNumber(value: number) {
  return Math.round(value).toLocaleString()
}

function formatCurrency(value: number, symbol: string) {
  const fractionDigits = Math.abs(value) < 100 ? 2 : 0
  return `${symbol}${value.toLocaleString(undefined, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: 2,
  })}`
}

function resolveQuotaDisplay(ch: Channel, t: ReturnType<typeof useTranslation>['t']): QuotaDisplay {
  const text = [
    ch.name,
    ch.vendorType,
    ch.planType,
    ch.planLabel,
    ch.baseUrl,
    ...(ch.models || []),
  ].join(' ').toLowerCase()
  const planText = `${ch.planType || ''} ${ch.planLabel || ''}`.toLowerCase()
  const explicitUnit = ch.quotaUnit

  if (ch.vendorType === 'Local' || explicitUnit === 'percent') {
    const used = ch.usedPercent ?? ch.quotaUsed ?? 0
    const limit = ch.quotaLimit ?? 100
    const progress = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
    return {
      title: t('channelCard.nodeLoad'),
      used,
      limit,
      unitLabel: t('channelCard.loadUnit'),
      valueText: `${formatCompactNumber(used)} / ${formatCompactNumber(limit)}%`,
      progressText: t('channelCard.loadProgress', { progress }),
      progress,
    }
  }

  const creditVendors = ['Cursor', 'Windsurf', 'Cline']
  const isCreditQuota = explicitUnit === 'credits'
    || creditVendors.includes(ch.vendorType)
    || hasText(planText, ['codingplan', 'coding plan', '订阅', '会员', '积分', 'trial'])

  if (isCreditQuota) {
    const limit = ch.quotaLimit ?? (ch.vendorType === 'Cursor' ? 500 : 50)
    const used = ch.quotaUsed ?? (ch.usedPercent != null ? Math.round((ch.usedPercent / 100) * limit) : 0)
    const progress = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
    return {
      title: t('channelCard.creditUsage'),
      used,
      limit,
      unitLabel: t('channelCard.creditUnit'),
      valueText: `${formatCompactNumber(used)} / ${formatCompactNumber(limit)}`,
      progressText: t('channelCard.usedProgress', { progress }),
      progress,
    }
  }

  const isBalanceQuota = explicitUnit === 'balance'
    || ['OpenAI', 'Anthropic', 'Google'].includes(ch.vendorType)
    || hasText(text, ['azure', 'deepseek', 'moonshot', 'minimax', 'glm', '智谱', 'openai', 'anthropic', 'gemini', 'google'])

  if (isBalanceQuota) {
    const currency = hasText(text, ['deepseek', 'moonshot', 'minimax', 'glm', '智谱', '人民币', 'cny', '¥']) ? '¥' : '$'
    const hasBalance = typeof ch.balance === 'number'
    const limit = ch.balanceLimit ?? ch.quotaLimit ?? (currency === '¥' ? 2_000 : 2_000)
    const used = hasBalance
      ? Math.max(0, limit - (ch.balance ?? 0))
      : ch.quotaUsed ?? (ch.usedPercent != null ? (ch.usedPercent / 100) * limit : 0)
    const displayValue = hasBalance ? (ch.balance ?? 0) : used
    const progress = limit > 0
      ? Math.min(100, Math.round(((hasBalance ? displayValue : used) / limit) * 100))
      : 0

    return {
      title: hasBalance ? t('channelCard.accountBalance') : t('channelCard.balanceUsage'),
      used,
      limit,
      unitLabel: t('channelCard.balanceUnit'),
      valueText: `${formatCurrency(displayValue, currency)} / ${formatCurrency(limit, currency)}`,
      progressText: hasBalance ? t('channelCard.remainingProgress', { progress }) : t('channelCard.usedProgress', { progress }),
      progress,
    }
  }

  const limit = ch.quotaLimit ?? 2_000
  const used = ch.quotaUsed ?? (ch.usedPercent != null ? Math.round((ch.usedPercent / 100) * limit) : 0)
  const progress = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
  const unitLabel = explicitUnit === 'requests' ? t('channelCard.requestUnit') : 'Tokens'

  return {
    title: explicitUnit === 'requests' ? t('channelCard.requestQuota') : t('channelCard.tokenQuota'),
    used,
    limit,
    unitLabel,
    valueText: `${formatCompactNumber(used)} / ${formatCompactNumber(limit)}`,
    progressText: t('channelCard.usedProgress', { progress }),
    progress,
  }
}

function UsageBar({ quota, error }: { quota: QuotaDisplay; error: boolean }) {
  return (
    <div className="gateway-quota">
      <div>
        <strong>{quota.valueText}<em className="gateway-quota-unit">{quota.unitLabel}</em></strong>
        <span>{quota.progressText}</span>
      </div>
      <b><i className={error ? 'is-danger' : ''} style={{ width: `${quota.progress}%` }} /></b>
    </div>
  )
}

export default function ChannelCard({ channel: ch, onEdit, onDelete }: Props) {
  const { t } = useTranslation()
  const isErr = ch.status === 'ERROR'
  const isLocal = ch.vendorType === 'Local'
  const plan = isLocal ? t('channelCard.localCluster')
    : ch.planType === 'codingplan' ? t('channelCard.subscriptionAccount')
    : ch.planType === 'trial' ? t('gateway.trialPlan')
    : ch.planType === 'api' ? t('gateway.apiPlan') : t('channelBilling.none')
  const models = ch.models?.length ? ch.models : ['*']
  const quota = resolveQuotaDisplay(ch, t)
  const resetLabel = ch.countdown || ch.expiresAt || (isLocal ? t('channelCard.continuousRunning') : '—')
  const tone = vendorTone[ch.vendorType] || 'slate'
  const providerId = resolveProviderId(ch)

  return (
    <article className={`gateway-channel-card is-${tone}${isErr ? ' is-error' : ''}`}>
      <div className="gateway-card-top">
        <div className="gateway-provider-identity">
          <span className={`gateway-provider-icon is-${providerId}`}>
            <ProviderIcon providerId={providerId} size={30} />
          </span>
          <div>
            <h2>{ch.name}</h2>
            <p>{plan}</p>
          </div>
        </div>
        <StatusBadge status={ch.status} errorMsg={ch.errorMsg} />
      </div>

      <div className="gateway-card-divider" />

      <div className="gateway-card-section">
        <p>{quota.title}</p>
        {ch.quotaUsed != null || ch.usedPercent != null || ch.balance != null
          ? <UsageBar quota={quota} error={isErr} />
          : <span>{t('common.noData')}</span>}
      </div>

      <div className="gateway-info-grid">
        <div>
          <span>{t('channelCard.resetCycle')}</span>
          <strong>{resetLabel}</strong>
        </div>
        <button type="button" className="gateway-model-link" onClick={() => onEdit(ch.id)}>
          <span>{t('channelCard.supportedModels')}</span>
          <strong>{t('channelCard.modelCount', { count: models.length })}</strong>
          <span className="material-symbols-outlined" aria-hidden="true">chevron_right</span>
        </button>
      </div>

      <div className="gateway-card-actions">
        <button type="button" className={isErr ? 'is-danger' : ''} onClick={() => onEdit(ch.id)}>
          {isErr ? t('channelCard.renewNow') : t('channelCard.editConfig')}
        </button>
        <button type="button" className="gateway-more-button" onClick={() => onDelete(ch.id)} aria-label={t('channelCard.deleteGateway')}>
          <span className="material-symbols-outlined">more_horiz</span>
        </button>
      </div>
    </article>
  )
}
