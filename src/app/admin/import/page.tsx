import type { Metadata } from 'next';
import { ImportPreview } from './import-preview';

export const metadata: Metadata = {
  title: 'Import riders · Race Results App',
};

export default function ImportPage() {
  return (
    <main className="wide">
      <h1>Import riders</h1>
      <p>
        Choose a registration CSV (a BikeReg export works). You’ll see the start list and any
        problems before anything is saved. Only name, team, category, bib, licence number and birth
        year are read; contact details are ignored.
      </p>
      <p className="hint">Preview only for now: nothing is saved yet.</p>
      <ImportPreview />
    </main>
  );
}
