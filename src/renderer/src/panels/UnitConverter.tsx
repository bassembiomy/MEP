import React, { useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { airForCooling, coolingOfAir, DEFAULT_BASIS, FLOW_UNITS, fromBtuh, fromCfm, HEAT_UNITS, toBtuh, toCfm } from '../engine/airUnits';

const shown = (v: number, digits: number): string => String(Number(v.toFixed(digits)));
const box = 'w-full bg-neutral-900 border border-neutral-800 text-neutral-200 text-xs px-2 py-1.5 rounded-lg font-mono focus:border-blue-600 focus:outline-none';

/** Type in any field: the others follow. `room`: airflow (CFM), cooling (Btu/h) and sensible share of the selected room. */
export const UnitConverter: React.FC<{ room?: { cfm: number; btuh: number; shr: number }; metric: boolean }> = ({ room, metric }) => {
  const [cfm, setCfm] = useState(400);
  const [btuh, setBtuh] = useState(() => Math.round(coolingOfAir(400, DEFAULT_BASIS)));
  const [basis, setBasis] = useState(DEFAULT_BASIS);
  /** Which side was typed last; the other one follows when the basis changes. */
  const [lead, setLead] = useState<'air' | 'heat'>('air');
  const [typing, setTyping] = useState<{ id: string; text: string } | null>(null);

  const air = (v: number, b = basis): void => { setLead('air'); setCfm(v); setBtuh(coolingOfAir(v, b)); };
  const cool = (v: number, b = basis): void => { setLead('heat'); setBtuh(v); setCfm(airForCooling(v, b)); };
  const rebase = (b: typeof basis): void => {
    setBasis(b);
    if (lead === 'air') setBtuh(coolingOfAir(cfm, b));
    else setCfm(airForCooling(btuh, b));
  };
  const field = (id: string, label: string, value: string, apply: (v: number) => void): React.ReactElement => (
    <label key={id} className="flex flex-col gap-1 text-[10px] text-neutral-400">
      {label}
      <input
        type="number" min={0} step="any" aria-label={`Convert ${label}`}
        value={typing?.id === id ? typing.text : value}
        onChange={(e) => {
          setTyping({ id, text: e.target.value });
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v) && v >= 0) apply(v);
        }}
        onBlur={() => setTyping(null)}
        className={box}
      />
    </label>
  );
  const k = metric ? 1 / 1.8 : 1;

  return (
    <details className="bg-neutral-950 border border-neutral-800 rounded-xl p-3">
      <summary className="cursor-pointer text-[11px] font-semibold text-neutral-300 flex items-center gap-1.5">
        <ArrowLeftRight size={13} className="text-blue-400" /> CFM / Btu converter
      </summary>
      <div className="flex flex-col gap-3 pt-3">
        <div className="grid grid-cols-3 gap-2">
          {FLOW_UNITS.map((u) => field(u.id, u.label, shown(fromCfm(cfm, u.id), u.digits), (v) => air(toCfm(v, u.id))))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {HEAT_UNITS.map((u) => field(u.id, u.label, shown(fromBtuh(btuh, u.id), u.digits), (v) => cool(toBtuh(v, u.id))))}
        </div>
        <div className="grid grid-cols-2 gap-2 border-t border-neutral-800 pt-2">
          {field('drop', `Air temperature drop, ${metric ? '°C' : '°F'}`, shown(basis.dropF * k, 1), (v) => v > 0 && rebase({ ...basis, dropF: v / k }))}
          {field('shr', 'Sensible share (SHR)', shown(basis.shr, 2), (v) => v > 0 && v <= 1 && rebase({ ...basis, shr: v }))}
        </div>
        <p className="text-[10px] text-neutral-500 leading-relaxed">
          Total Btu/h = 1.08 × CFM × ΔT(°F) ÷ SHR, standard air at sea level. This basis gives {Math.round(airForCooling(12000, basis))} CFM per TR.
        </p>
        {room && (
          <button
            type="button"
            onClick={() => {
              // the drop that ties this room's own airflow to its own load
              const b = { shr: room.shr, dropF: (room.btuh * room.shr) / (1.08 * room.cfm) };
              setBasis(b); setLead('heat'); setCfm(room.cfm); setBtuh(room.btuh);
            }}
            className="text-[11px] text-blue-300 bg-blue-600/10 hover:bg-blue-600/20 border border-blue-500/20 rounded-lg py-1.5 cursor-pointer"
          >
            Use the selected room
          </button>
        )}
      </div>
    </details>
  );
};
