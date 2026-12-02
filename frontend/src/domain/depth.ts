import { parseDepthCentimeters } from '@/api/contract-service'

/** 采样深度补采判定阈值（厘米）：正式采用深度不足 20 厘米时需要补采。 */
export const SUPPLEMENT_DEPTH_THRESHOLD_CM = 20

export type DepthVerdict = {
  cm: number | null
  needSupplement: boolean
  reason: string
}

/** 以正式采用的深度判定是否达到 20 厘米。 */
export function judgeSupplement(depthText: string, thresholdCm: number = SUPPLEMENT_DEPTH_THRESHOLD_CM): DepthVerdict {
  const cm = parseDepthCentimeters(depthText)
  if (cm === null) {
    return { cm: null, needSupplement: false, reason: `深度「${depthText}」无法解析为厘米，暂不自动开出补采` }
  }
  if (cm < thresholdCm) {
    return { cm, needSupplement: true, reason: `正式采用深度 ${cm} 厘米 < ${thresholdCm} 厘米，需要在原样点下补采` }
  }
  return { cm, needSupplement: false, reason: `正式采用深度 ${cm} 厘米 ≥ ${thresholdCm} 厘米，不需要补采` }
}

/** 把深度数值格式化为带单位的中文文案。 */
export function formatDepthCm(cm: number): string {
  return `${Number.isInteger(cm) ? cm : cm.toFixed(1)}厘米`
}

/** 生成补采安排编号：同一原 P7 固定一个编号，保证幂等。 */
export function supplementCode(pointCode: string): string {
  const normalized = pointCode.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '') || 'P'
  return `BC-${normalized}-001`
}
