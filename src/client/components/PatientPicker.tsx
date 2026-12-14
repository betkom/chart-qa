import type { PatientSummary } from '../api.js';

interface Props {
  patients: PatientSummary[];
  selectedId: string;
  onSelect: (patientId: string) => void;
}

export function PatientPicker({ patients, selectedId, onSelect }: Props) {
  return (
    <div className="patient-picker">
      <label htmlFor="patient-select">Patient Chart</label>
      <select
        id="patient-select"
        value={selectedId}
        onChange={(e) => onSelect(e.target.value)}
      >
        {patients.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.mrn} · DOB {p.dob})
          </option>
        ))}
      </select>
    </div>
  );
}
