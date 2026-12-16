import type { Lang } from '../stores/appStore'

const copy = {
  title: ['计费账号', 'Billing accounts', '計費帳號', '請求アカウント', '결제 계정', 'Cuentas de facturación', 'Comptes de facturation'],
  create: ['新增账号', 'New account', '新增帳號', 'アカウントを追加', '계정 추가', 'Nueva cuenta', 'Nouveau compte'],
  name: ['账号别名', 'Account alias', '帳號別名', '表示名', '계정 이름', 'Alias', 'Nom du compte'],
  mode: ['计费方式', 'Billing method', '計費方式', '請求方式', '결제 방식', 'Tipo de cobro', 'Facturation'],
  subscription: ['订阅制', 'Subscription', '訂閱制', 'サブスクリプション', '구독', 'Suscripción', 'Abonnement'],
  trial: ['试用', 'Trial', '試用', '試用', '체험', 'Prueba', 'Essai'],
  local: ['本地模型', 'Local model', '本機模型', 'ローカルモデル', '로컬 모델', 'Modelo local', 'Modèle local'],
  plan: ['套餐名称', 'Plan', '方案名稱', 'プラン', '요금제', 'Plan', 'Forfait'],
  monthly: ['月费（选填）', 'Monthly fee (optional)', '月費（選填）', '月額（任意）', '월 요금 (선택)', 'Cuota mensual (opcional)', 'Tarif mensuel (facultatif)'],
  currency: ['支付币种', 'Payment currency', '支付幣別', '支払い通貨', '결제 통화', 'Moneda de pago', 'Devise de paiement'],
  unit: ['供应商计费单位', 'Provider unit', '供應商計費單位', '事業者の課金単位', '공급자 단위', 'Unidad del proveedor', 'Unité du fournisseur'],
  credits: ['积分', 'Credits', '點數', 'クレジット', '크레딧', 'Créditos', 'Crédits'],
  conversion: ['兑换方式', 'Conversion', '兌換方式', '換算方法', '환산 방식', 'Conversión', 'Conversion'],
  direct: ['直接填写比例', 'Direct rate', '直接輸入比例', 'レートを入力', '직접 입력', 'Tasa directa', 'Taux direct'],
  recharge: ['按充值换算', 'From top-up', '依儲值換算', 'チャージ額から計算', '충전액 기준', 'Según recarga', 'Selon la recharge'],
  paid: ['充值实付', 'Amount paid', '實付金額', '支払額', '실제 결제액', 'Importe pagado', 'Montant payé'],
  credited: ['到账数量（含赠送）', 'Units received incl. bonus', '到帳數量（含贈送）', '受取額（特典込み）', '지급량 (보너스 포함)', 'Unidades con bonificación', 'Unités avec bonus'],
  kind: ['计价方式', 'Pricing', '計價方式', '料金設定', '요금 산정', 'Tarificación', 'Tarification'],
  tokens: ['固定 Token 包', 'Token pack', '固定 Token 包', 'トークンパック', '토큰 묶음', 'Paquete de tokens', 'Lot de tokens'],
  model: ['按模型单价', 'Model prices', '依模型單價', 'モデル別単価', '모델별 단가', 'Precio por modelo', 'Prix par modèle'],
  debit: ['仅按供应商扣费', 'Recorded debits only', '僅依供應商扣費', '実際の課金記録のみ', '실제 차감 내역만', 'Solo cargos registrados', 'Débits enregistrés uniquement'],
  debitAmount: ['本条扣费（选填）', 'Debit for this record (optional)', '本筆扣費（選填）', 'この記録の課金額（任意）', '이번 차감량 (선택)', 'Cargo del registro (opcional)', 'Débit de la ligne (facultatif)'],
  rateScope: ['新价格从该记录的时间起生效，直到下一版价格。', 'New prices apply from this record until the next rate change.', '新價格從此筆紀錄開始，至下次調價。', 'この記録から次回の料金変更まで適用されます。', '이 기록부터 다음 요금 변경 전까지 적용됩니다.', 'El precio rige desde este registro hasta el próximo cambio.', 'Tarif valable à partir de cette ligne jusqu’au prochain changement.'],
  linkHint: ['选择智能体和起始时间，将本机记录关联到这个账号。', 'Choose an agent and a start time to link local records.', '選擇智慧體和開始時間以關聯本機紀錄。', 'エージェントと開始時刻を選んで記録を紐付けます。', '에이전트와 시작 시각을 선택해 연결하세요.', 'Elige un agente y la hora de inicio para vincular registros.', 'Choisissez un agent et une date de début pour associer les usages.'],
  debitHint: ['没有逐笔扣费记录时，API 消耗将显示为未计价。', 'Without a recorded debit, usage stays unpriced.', '缺少逐筆扣費時，用量將顯示為未計價。', '課金記録がない場合は未計算です。', '차감 기록이 없으면 미산정으로 표시됩니다.', 'Sin cargos registrados, el uso queda sin precio.', 'Sans débit, le coût reste inconnu.'],
  size: ['每包 Token 数', 'Tokens per pack', '每包 Token 數', 'パック内のトークン数', '묶음당 토큰 수', 'Tokens por paquete', 'Tokens par lot'],
  prices: ['每百万 Token 单价，* 匹配其他模型', 'Per 1M tokens. * covers other models.', '每百萬 Token 單價，* 匹配其他模型', '100万トークン単価。* は他のモデル', '100만 토큰 단가. *는 기타 모델', 'Por millón de tokens. * para otros modelos.', 'Par million de tokens. * pour les autres modèles.'],
  pricingFrom: ['更新计价规则', 'Update prices', '更新計價規則', '料金を更新', '요금 수정', 'Actualizar precios', 'Modifier les tarifs'],
  binding: ['关联本机用量', 'Link local usage', '關聯本機用量', 'ローカル使用量を紐付け', '로컬 사용량 연결', 'Vincular uso local', 'Associer les usages locaux'],
  none: ['暂不新增关联', 'No new link', '暫不新增關聯', '紐付けを追加しない', '연결 추가 안 함', 'Sin nuevo vínculo', 'Aucun nouveau lien'],
  all: ['全部智能体', 'All agents', '全部智慧體', '全エージェント', '모든 에이전트', 'Todos los agentes', 'Tous les agents'],
  provider: ['供应商（留空不限）', 'Provider (optional)', '供應商（選填）', '事業者（任意）', '공급자 (선택)', 'Proveedor (opcional)', 'Fournisseur (facultatif)'],
  now: ['仅从现在生效', 'From now on', '從現在生效', '今から適用', '지금부터', 'Desde ahora', 'Dès maintenant'],
  history: ['指定起始时间', 'Choose start time', '指定起始時間', '開始日時を指定', '시작 시간 지정', 'Elegir inicio', 'Choisir le début'],
  from: ['生效时间', 'Effective from', '生效時間', '開始', '적용 시작', 'Inicio', 'Début'],
  until: ['关联截止（选填，不含）', 'Link until (optional, exclusive)', '關聯截止（選填，不含）', '紐付け終了（任意、未満）', '종료 시각 (선택, 미포함)', 'Fin opcional, excluido', 'Fin facultative, exclue'],
  event: ['仅关联本条记录', 'Only this record', '僅關聯此筆紀錄', 'この記録のみ', '이 기록만', 'Solo este registro', 'Cette ligne uniquement'],
  undo: ['撤销关联', 'Unlink', '撤銷關聯', '解除', '연결 해제', 'Desvincular', 'Dissocier'],
  restore: ['保留关联', 'Keep link', '保留關聯', '紐付けを保持', '연결 유지', 'Mantener vínculo', 'Garder le lien'],
  preview: ['预览变更', 'Preview changes', '預覽變更', '変更を確認', '변경 미리보기', 'Ver cambios', 'Aperçu des modifications'],
  affected: ['受影响记录', 'Affected records', '受影響紀錄', '変更対象', '변경 대상', 'Registros afectados', 'Lignes affectées'],
  conflicts: ['关联冲突，保留待归属', 'Conflicting links, kept unassigned', '關聯衝突，保留未歸屬', '競合、未割り当て', '충돌로 미할당', 'Conflictos sin asignar', 'Conflits non attribués'],
  before: ['变更前', 'Before', '變更前', '変更前', '변경 전', 'Antes', 'Avant'],
  after: ['变更后', 'After', '變更後', '変更後', '변경 후', 'Después', 'Après'],
  priced: ['已计价', 'Priced', '已計價', '計算済み', '산정 완료', 'Con precio', 'Chiffrés'],
  invalid: ['请检查别名、日期及价格。兑换数值须大于零，模型名不可重复。', 'Check the alias, dates and prices. Use positive rates and unique model names.', '請檢查別名、日期及價格。兌換數值須大於零，模型名不可重複。', '別名、日付、価格を確認してください。レートは正数で、モデル名は一意にしてください。', '별칭, 날짜, 가격을 확인하세요. 양수 환율 및 고유한 모델 이름이 필요합니다.', 'Revisa alias, fechas y precios. Usa tasas positivas y modelos únicos.', 'Vérifiez le nom, les dates et les prix. Taux positifs et modèles uniques requis.'],
  duplicate: ['该账号别名已使用', 'Alias already in use', '此別名已使用', '使用中の名前です', '이미 사용 중인 별칭', 'Alias en uso', 'Nom déjà utilisé'],
  failed: ['保存失败，请重试', 'Save failed. Try again.', '儲存失敗，請重試', '保存に失敗しました', '저장 실패. 다시 시도하세요.', 'No se pudo guardar.', 'Enregistrement impossible.'],
}

const locales: Lang[] = ['zh', 'en', 'zh-tw', 'ja', 'ko', 'es', 'fr']

export function billingEditorCopy(language: string) {
  const index = locales.indexOf(language as Lang)
  return (key: keyof typeof copy) => copy[key][index] ?? copy[key][1]
}
