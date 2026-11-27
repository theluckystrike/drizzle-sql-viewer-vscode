'use strict';
module.exports = {
  prefix: 'zovoDrizview',
  triesKey: 'zovoDrizview.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditMigrations', title: 'Audit Drizzle migration safety', command: 'zovoDrizview.auditMigrations' },
    { id: 'diffJournals', title: 'Compare two Drizzle configs or journals', command: 'zovoDrizview.diffJournals' },
    { id: 'exportMigrationLog', title: 'Export migration timeline and risks', command: 'zovoDrizview.exportMigrationLog' },
  ],
};
