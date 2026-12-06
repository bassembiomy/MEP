// Standard AutoCAD Color Index (ACI 1-9 & common palette) to HEX colors.
export function aciToHexColor(aci: number): string {
  const aciMap: Record<number, string> = {
    1: '#ef4444', // Red
    2: '#eab308', // Yellow
    3: '#22c55e', // Green
    4: '#06b6d4', // Cyan
    5: '#3b82f6', // Blue
    6: '#d946ef', // Magenta
    7: '#f8fafc', // White / Light
    8: '#64748b', // Dark Gray
    9: '#cbd5e1' // Light Gray
  }
  if (aciMap[aci]) return aciMap[aci]
  if (aci >= 10 && aci <= 249) {
    // Generate harmonious RGB for other standard AutoCAD color indexes
    const hue = Math.round(((aci - 10) / 240) * 360)
    return `hsl(${hue}, 70%, 60%)`
  }
  return '#94a3b8'
}
