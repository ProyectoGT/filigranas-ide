// Sandbox → PR y CI → Dokploy staging → DNS → TLS → verificación → vuelta atrás.
// Usa los comandos que lanza una persona: la receta `entrega_integrada` exige abrir las puertas de Jev.
const c = config, hechos = [];
const paso = async (nombre, f) => {
  try { const r = await f(); hechos.push(nombre); return r; }
  catch (e) { throw Error(`${nombre}: ${e?.message ?? e} · completados: ${hechos.join(', ') || 'ninguno'}`); }
};
const exige = (ok, texto) => { if (!ok) throw Error(`falta requisito: ${texto}`); };
// Aprobación humana en la ventana: muestra el plan exacto.
const aprobar = (titulo, plan) => new Promise((ok, no) => {
  const d = document.createElement('div'), h = document.createElement('h2'), pre = document.createElement('pre');
  const si = document.createElement('button'), cancelar = document.createElement('button');
  d.style = 'position:fixed;inset:0;z-index:99999;background:#111;color:#eee;padding:60px;font:15px system-ui;overflow:auto';
  h.textContent = titulo; pre.textContent = JSON.stringify(plan, null, 2); si.textContent = 'Aprobar'; cancelar.textContent = 'Cancelar';
  si.onclick = () => { d.remove(); ok(); };
  cancelar.onclick = () => { d.remove(); no(Error('cancelado por la persona')); };
  d.append(h, pre, cancelar, ' ', si); document.body.append(d);
});

const link = await paso('requisitos', async () => {
  await inv('set_root', { path: c.root });
  exige(!(await inv('automation_status', { project: null })).globalPaused, 'pausa global desactivada');
  const estado = Object.fromEntries((await inv('integrations_status', { project: c.project })).map(s => [s.id, s.health?.state]));
  for (const id of ['sandbox', 'github', 'dokploy', 'cloudflare']) exige(estado[id] === 'ready', `${id} operativo (${estado[id]})`);
  const l = (await inv('dokploy_links_list', { project: c.project })).find(x => x.id === c.dokployLinkId);
  exige(l?.environment === 'staging', 'vínculo Dokploy de staging');
  exige(c.ciSha === c.headSha, 'CI en verde para el commit exacto');
  exige((await inv('dokploy_rollbacks_list', { linkId: l.id })).some(r => r.rollbackId === c.rollbackId), 'versión anterior disponible para volver atrás');
  exige((await inv('cloudflare_zone_verify_tls', { connectionId: c.connectionId, zoneId: c.zoneId })).strictVerified, 'TLS Full (Strict) en la zona');
  return l;
});

await paso('sandbox', async () => {
  const vm = await inv('sandbox_create', { input: { project: c.project, workspaceId: c.workspaceId, provider: 'shell' } });
  try { exige((await inv('sandbox_exec', { runtimeId: vm.runtimeId, command: ['true'] })).exitCode === 0, 'ejecución en la microVM'); }
  finally {
    await inv('sandbox_stop', { runtimeId: vm.runtimeId });
    await inv('sandbox_remove', { runtimeId: vm.runtimeId, discardUnexported: true });
  }
});

// Nunca repite un despliegue: si queda incierto, se detiene para reconciliarlo.
const desplegar = async plan => {
  await inv('dokploy_deploy_execute', { deploymentId: plan.id });
  for (let i = 0; i < 60; i++) {
    const d = await inv('dokploy_deploy_verify', { deploymentId: plan.id });
    if (d.status === 'verified') return d;
    if (['failed', 'cancelled', 'uncertain'].includes(d.status)) throw Error(`despliegue ${d.status}; no se repite`);
    await sleep(10000);
  }
  throw Error('el despliegue no terminó en 10 minutos');
};
const aplicar = async (titulo, plan) => {
  await aprobar(titulo, plan);
  await inv('cloudflare_dns_plan_transition', { planId: plan.id, nextStatus: 'approved' });
  const r = await inv('cloudflare_dns_plan_apply', { planId: plan.id, connectionId: c.connectionId });
  if (!['applied', 'reconciled'].includes(r.status)) throw Error(`DNS ${r.status}; reconcilia antes de seguir`);
  return r;
};

const despliegue = await paso('staging', async () => {
  await aprobar('Desplegar en staging', { servicio: link.appId, commit: c.headSha });
  return desplegar(await inv('dokploy_deploy_plan_coordinated', {
    linkId: link.id, revisionSha: c.headSha, imageDigest: null, approvalToken: null,
    coordination: { ciGreen: true, ciSha: c.ciSha, qaSmokeStatus: 'not_applicable', qaJustification: 'ensayo H4', automated: false },
  }));
});

let dns, verificado;
try {
  // El registro debe existir antes: la vuelta atrás restaura su valor, nunca lo borra.
  dns = await paso('dns', async () => {
    await inv('cloudflare_domain_link', { zoneId: c.zoneId, hostname: c.recordName, deploymentId: despliegue.id });
    const input = { zoneId: c.zoneId, recordType: c.recordType, recordName: c.recordName, beforeValue: c.beforeValue, afterValue: c.afterValue };
    return aplicar('Cambiar el DNS de ensayo', await inv('cloudflare_dns_plan_create', { input }));
  });
  verificado = await paso('tls y verificación', () => inv('cloudflare_domain_verify', { planId: dns.id }));
} finally {
  if (dns) await paso('vuelta atrás DNS', async () => aplicar('Restaurar el DNS', await inv('cloudflare_dns_plan_rollback', { planId: dns.id })));
  await paso('vuelta atrás staging', async () => {
    await aprobar('Restaurar staging', { commit: c.previousSha });
    const permiso = await inv('dokploy_approval_grant', { linkId: link.id, action: 'rollback', revisionSha: c.previousSha });
    return desplegar(await inv('dokploy_rollback_plan', {
      linkId: link.id, targetRevisionSha: c.previousSha, rollbackAuthorized: true, restoreDbOrVolumes: false,
      approvalToken: permiso.token, rollbackId: c.rollbackId,
    }));
  });
}
return { hechos, verificado };
