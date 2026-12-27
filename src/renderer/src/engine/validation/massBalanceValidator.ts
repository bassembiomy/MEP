import { EquipmentServiceZone } from '../zoning/zonePartitioner';
import { OutdoorAirSystem } from '../outdoorAir/freshAirRouter';
import { ValidationPointResult } from './airflowValidator';

export function validateSystemAirMassBalance(
  zones: EquipmentServiceZone[],
  outdoorAirSystem?: OutdoorAirSystem
): ValidationPointResult {
  const totalSupply = zones.reduce((sum, z) => sum + z.supplyCfm, 0);
  const totalReturn = zones.reduce((sum, z) => sum + z.returnCfm, 0);
  const totalOa = outdoorAirSystem ? outdoorAirSystem.designOutdoorAirCfm : zones.reduce((sum, z) => sum + z.outdoorAirCfm, 0);

  // Air balance at the units: supply = return + outdoor air. The room then loses the outdoor air by exhaust and
  // exfiltration, so outdoor air above zero keeps it at positive pressure.
  const strategy = outdoorAirSystem?.pressurizationStrategy || 'positive';
  const imbalance = totalSupply - totalReturn - totalOa;
  const tolerance = Math.max(20, totalSupply * 0.05);
  const isBalanced = Math.abs(imbalance) <= tolerance && (strategy !== 'positive' || totalOa > 0);

  return {
    pointIndex: 3,
    pointName: 'System Air Mass Balance',
    status: isBalanced ? 'PASS' : 'WARNING',
    metric: `Supply: ${totalSupply} CFM, Return: ${totalReturn} CFM, OA: ${totalOa} CFM [Strategy: ${strategy.toUpperCase()}]`,
    criteria: 'Supply = Return + Outdoor Air (within 5 %)',
    message: isBalanced
      ? `Units are balanced; ${totalOa} CFM of outdoor air leaves by exhaust and exfiltration`
      : `Unit air balance is off by ${Math.round(imbalance)} CFM`
  };
}
