/**
 * Spacing rules of the zone control valve assembly, kept as data (sub-project 9, spec §7.2 / §7.6).
 * NFPA 13 fixes the order and the devices of the assembly, not the millimetres between them: the distances come from the
 * listing and the installation instructions of each device, which NFPA 13 requires to be followed. Every value carries
 * its source and must be verified against the selected product's installation sheet.
 */
export interface TrimSpacingValue {
  value: number;
  source: string;
}

const FS_LISTING =
  'vane-type waterflow detector listing / installation instructions (NFPA 13 requires installation per listing); verify against the selected product';

export const TRIM_SPACING = {
  /** Flow switch from any fitting that changes direction: this many pipe diameters ... */
  fsFromFittingDiameters: { value: 6, source: FS_LISTING },
  /** ... but never less than this, mm. */
  fsFromFittingMinMm: { value: 150, source: FS_LISTING },
  /** Flow switch from any valve or drain outlet, measured between centrelines, mm. */
  fsFromValveMm: { value: 610, source: FS_LISTING },
  /** Clear gap between two in-line bodies, mm, beyond 1 x the pipe outside diameter (wrench and maintenance access). */
  bodyGapMm: { value: 50, source: 'wrench and maintenance access to flanges and handwheels' },
  /** Gauge (with its gauge cock) from any valve body, mm, on its own branch (wrench and maintenance access). */
  gaugeFromValveMm: { value: 150, source: 'wrench and maintenance access to the gauge cock and the valve body' },
  /** Inspector's test and drain outlet downstream of the flow switch, mm, so that opening it proves the alarm. */
  itdAfterFsMm: { value: 300, source: 'opening the test connection must flow water through the flow switch (NFPA 13 test connection); ' + FS_LISTING }
} satisfies Record<string, TrimSpacingValue>;

export type TrimSpacing = Record<keyof typeof TRIM_SPACING, TrimSpacingValue>;
