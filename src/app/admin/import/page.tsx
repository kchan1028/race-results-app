import type { Metadata } from 'next';
import { glossary } from '../../../content/help';
import { HelpTerm } from '../../help/help-term';
import { HelpFrame } from '../../help/page-help';
import { ImportPreview } from './import-preview';

export const metadata: Metadata = {
  title: 'Import riders · Race Results App',
};

export default function ImportPage() {
  return (
    <HelpFrame page="importRiders" stack>
      <main className="wide">
        <h1>Import riders</h1>
        <p>
          Choose a registration CSV (a BikeReg export works). You’ll see the start list and any
          problems before anything is saved. Only name, team, <HelpTerm entry={glossary.category}>category</HelpTerm>, <HelpTerm entry={glossary.bib}>bib</HelpTerm>, licence number and birth
          year are read; contact details are ignored.
        </p>
        <ImportPreview />
      </main>
    </HelpFrame>
  );
}
