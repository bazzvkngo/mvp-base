import React, {useCallback, useEffect, useRef, useState} from "react";
import {Lock, Pencil, RefreshCw, ShieldCheck, Trash2, UserPlus} from "lucide-react";
import AppIcon from "../components/ui/AppIcon";
import Button from "../components/ui/Button";
import ModuleHeader from "../components/ui/ModuleHeader";
import ResponsiveDialog from "../components/ui/ResponsiveDialog";
import {SkeletonRegion, SkeletonTable} from "../components/ui/Skeleton";
import StatusBadge from "../components/ui/StatusBadge";
import TeamInvitationsPanel from "../features/employees/TeamInvitationsPanel";
import {
  BUSINESS_MEMBER_ROLE_LABELS,
  BUSINESS_MEMBER_STATUS_LABELS,
  MANAGEABLE_BUSINESS_MEMBER_ROLES,
  VETERINARY_EMPLOYEE_PRESETS,
  businessMemberProfileLabel,
  canManageBusinessMembers,
  canReadBusinessMembers,
  getEmployeeProfileModules,
  getEmployeePresetStatus,
  isValidBusinessMemberEmail,
  normalizeBusinessMemberEmail,
} from "../domain/businessMemberModel.mjs";
import {BUSINESS_MODULE_LABELS, VETERINARY_PROFILE_MODULES} from "../domain/rbac.mjs";
import {
  INVITATION_SENT_MESSAGE,
  adaptBusinessInvitation,
  groupBusinessInvitations,
} from "../domain/teamInvitationModel.mjs";
import {getWorkMemberIdentity} from "../domain/workModel.mjs";
import {
  actualizarMembresiaNegocio,
  actualizarPerfilEmpleado,
  crearPerfilEmpleado,
  eliminarPerfilEmpleado,
  listarMiembrosNegocio,
  listarPerfilesEmpleados,
  prepararPerfilesVeterinaria,
} from "../services/businessMemberService.js";
import {
  createRequestId,
  invitarMiembroNegocio,
  listarInvitacionesNegocio,
  revocarInvitacionNegocio,
} from "../services/teamInvitationService.js";
import {getRouteMeta} from "../app/navigation";
import "../features/employees/employees.css";

const MODULE = getRouteMeta("/empleados");

const PREDEFINED_PROFILES = ["OWNER", ...MANAGEABLE_BUSINESS_MEMBER_ROLES];
const VETERINARIAN_PRESET = VETERINARY_EMPLOYEE_PRESETS.find(
  (preset) => preset.modulos.includes(VETERINARY_PROFILE_MODULES.asignado)
);
const VETERINARY_ONLY_MODULES = Object.values(VETERINARY_PROFILE_MODULES);
const generatedVeterinaryModule = (id) => VETERINARY_PROFILE_MODULES[/^vet_preset_(secretaria|tecnico)(?:_\d+)?$/.exec(id)?.[1]];
const isGeneratedVeterinaryProfile = ({id}) => Boolean(generatedVeterinaryModule(id));
const isReadyVeterinaryProfile = ({id, modulos}) => modulos.length === 1 && modulos[0] === generatedVeterinaryModule(id);
const PREDEFINED_PROFILE_DESCRIPTIONS = Object.freeze({
  OWNER: "Acceso completo al negocio, incluida la administración de miembros y perfiles.",
  ADMIN: "Acceso amplio a los módulos del negocio, salvo funciones reservadas al propietario. No ve ganancia, margen ni balance.",
  VENTAS: "Clientes, cotizaciones y ventas, con consulta de inventario y referencias.",
  COMPRAS: "Proveedores, órdenes, recepciones y compras, con acceso a inventario y costos.",
  TECNICO: "Inventario y proyectos y trabajos para consulta y operación técnica.",
  FINANZAS: "Ventas, compras, inventario, reportes, rentabilidad y finanzas.",
  MEMBER: "Consulta transversal del negocio y operación técnica de proyectos y trabajos.",
  SECRETARIA: "Solo su cuenta por ahora. No ve costos ni datos del negocio; sus módulos se definirán más adelante.",
});
// Los módulos agrupados como el menú lateral. Los valores y
// BUSINESS_MODULES siguen siendo la única lista de módulos; uno que no figure aquí cae en "Otros".
const MODULE_GROUPS = Object.freeze([
  {id: "inicio", label: "Inicio", modules: ["reportes"]},
  {id: "comercial", label: "Comercial", modules: ["clientes", "cotizaciones", "ventas"]},
  {id: "operacion", label: "Operación", modules: [
    "trabajos", "inventario", "veterinaria_asignada", "veterinaria_recepcion", "veterinaria_triage",
  ]},
  {id: "abastecimiento", label: "Abastecimiento", modules: ["proveedores", "ordenes_compra", "recepciones", "compras"]},
  {id: "gestion", label: "Gestión", modules: ["empresa", "empleados"]},
]);
const groupedModules = (availableModules) => {
  const listed = new Set(MODULE_GROUPS.flatMap((group) => group.modules));
  const rest = availableModules.filter((moduleId) => !listed.has(moduleId));
  return [
    ...MODULE_GROUPS.map((group) => ({...group, modules: group.modules.filter((moduleId) => availableModules.includes(moduleId))})).filter((group) => group.modules.length),
    ...(rest.length ? [{id: "otros", label: "Otros", modules: rest}] : []),
  ];
};
const cleanError = (error, fallback) =>
  String(error?.message || "").replace(/^Firebase:\s*/i, "").trim() || fallback;
const profileLabel = (member) => businessMemberProfileLabel(member);
// Sin nombre registrado la persona se identifica por su correo.
const memberName = (member) => getWorkMemberIdentity(member);
// El correo va bajo el nombre solo cuando hay un nombre real; si el nombre ya es el correo no se repite.
const memberEmailLine = (member) => {
  const email = String(member.correo || "").trim();
  if (!email || email === "Sin correo disponible") return "";
  return email.toLowerCase() === memberName(member).toLowerCase() ? "" : email;
};
const selectionFor = (member) => member.profileId ? `profile:${member.profileId}` : `role:${member.rol}`;
const decodeSelection = (value) => value.startsWith("profile:")
  ? {rol: "MEMBER", profileId: value.slice(8)}
  : {rol: value.slice(5), profileId: ""};

function ProfileOptions({profiles, veterinaryProfiles, actorRole, currentProfile}) {
  return <>
    <optgroup label="Perfiles predefinidos">
      {MANAGEABLE_BUSINESS_MEMBER_ROLES
        .filter((item) => actorRole === "OWNER" || item !== "ADMIN")
        .map((item) => <option key={item} value={`role:${item}`}>{BUSINESS_MEMBER_ROLE_LABELS[item]}</option>)}
    </optgroup>
    {veterinaryProfiles.length > 0 && <optgroup label="Perfiles de Veterinaria">
      {veterinaryProfiles.map((item) => <option key={item.id} value={`profile:${item.id}`}>{item.nombre}</option>)}
    </optgroup>}
    {profiles.length > 0 && <optgroup label="Perfiles personalizados">
      {profiles.map((item) => <option key={item.id} value={`profile:${item.id}`}>{item.nombre}</option>)}
    </optgroup>}
    {currentProfile && <optgroup label="Perfil actual">
      <option value={`profile:${currentProfile.id}`} disabled>{currentProfile.nombre}</option>
    </optgroup>}
  </>;
}

function MemberActions({member, profiles, veterinaryProfiles, actorRole, currentUserUid, loading, busy, onProfile, onStatus}) {
  if (member.rol === "OWNER") return <span className="employees-readonly-label">Solo lectura</span>;
  const self = member.uid === currentUserUid;
  const currentProfile = member.profileId &&
    ![...profiles, ...veterinaryProfiles].some((item) => item.id === member.profileId)
    ? {id: member.profileId, nombre: profileLabel(member)}
    : null;
  return <div className="employees-actions">
    <select aria-label={`Perfil de ${memberName(member)}`} value={selectionFor(member)} disabled={busy || loading || self} onChange={(event) => onProfile(member, event.target.value)}>
      <ProfileOptions profiles={profiles} veterinaryProfiles={veterinaryProfiles} actorRole={actorRole} currentProfile={currentProfile} />
    </select>
    <Button type="button" variant={member.estado === "activo" ? "ghost-danger" : "secondary"} loading={busy} disabled={self} onClick={() => onStatus(member)}>
      {busy ? "Procesando..." : member.estado === "activo" ? "Desactivar" : "Reactivar"}
    </Button>
    {self && <small>Tu propio acceso no se modifica aquí.</small>}
  </div>;
}

function VeterinaryProfilesPanel({profiles, veterinaryProfiles, creatingPreset, onAdd, onEdit, onDelete}) {
  const veterinarianStatus = getEmployeePresetStatus(profiles, VETERINARIAN_PRESET);
  return (
    <section className="employees-profiles__section" aria-labelledby="veterinary-profiles-title">
      <header className="employees-panel-header">
        <div>
          <h2 id="veterinary-profiles-title" className="erp-panel-title">Perfiles para Veterinaria</h2>
          <p className="erp-secondary-text">Recepción veterinaria y Técnico veterinario quedan disponibles automáticamente al invitar a alguien o cambiar su acceso.</p>
        </div>
      </header>
      <div className="erp-table-region">
        <table className="erp-table employees-table employees-profiles-table">
          <thead><tr><th>Perfil</th><th>Qué puede hacer</th><th>Disponibilidad</th></tr></thead>
          <tbody>
            {veterinaryProfiles.map((profile) => (
              <tr key={profile.id}>
                <td><strong>{profile.nombre}</strong></td>
                <td>{profile.descripcion}</td>
                <td>
                  <span className="erp-secondary-text">Listo para asignar</span>
                  {!isGeneratedVeterinaryProfile(profile) && <ProfileRowActions profile={profile} onEdit={onEdit} onDelete={onDelete} />}
                </td>
              </tr>
            ))}
            <tr>
              <td><strong>{VETERINARIAN_PRESET.nombre}</strong></td>
              <td>{VETERINARIAN_PRESET.descripcion}</td>
              <td>{veterinarianStatus === "disponible"
                ? <Button type="button" variant="secondary" loading={creatingPreset}
                  onClick={onAdd} aria-label="Agregar perfil Veterinario">Agregar perfil</Button>
                : <span className="erp-secondary-text">{veterinarianStatus === "creado" ? "Listo para asignar" : "Nombre ocupado por otro perfil"}</span>}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ProfileRowActions({profile, onEdit, onDelete}) {
  return <div className="client-row-actions employees-row-icons">
    <button type="button" onClick={() => onEdit(profile)} aria-label={`Editar perfil ${profile.nombre}`} title="Editar perfil"><AppIcon icon={Pencil} size={17} /></button>
    <button type="button" onClick={() => onDelete(profile)} aria-label={`Eliminar perfil ${profile.nombre}`} title="Eliminar perfil"><AppIcon icon={Trash2} size={17} /></button>
  </div>;
}

// Una tabla compacta por tipo de perfil. Si la carga falló y no hay perfiles propios, la sección
// de personalizados no se dibuja: el aviso de error con Reintentar ya está arriba y no se muestra un falso vacío.
function ProfilesPanel({profiles, availableModules, canManage, loadFailed, onCreate, onEdit, onDelete, veterinaryPresets}) {
  const showCustom = !(loadFailed && profiles.length === 0);
  return <section className="erp-panel employees-profiles">
    <section className="employees-profiles__section" aria-labelledby="system-profiles-title">
      <header className="employees-panel-header"><div><h2 id="system-profiles-title" className="erp-panel-title">Perfiles del sistema</h2><p className="erp-secondary-text">Son perfiles fijos y no se pueden modificar. Los asignas al invitar a alguien o desde la pestaña Empleados (Propietario no se asigna y Administrador solo lo asigna el propietario).</p></div></header>
      <div className="erp-table-region"><table className="erp-table employees-table employees-profiles-table"><thead><tr><th>Perfil</th><th>Qué puede ver</th></tr></thead><tbody>{PREDEFINED_PROFILES.map((role) => <tr key={role}><td><span className="employees-profile-name"><span className="employees-profile-lock" role="img" aria-label="Perfil protegido" title="Perfil protegido"><AppIcon icon={Lock} size={14} /></span><strong>{BUSINESS_MEMBER_ROLE_LABELS[role]}</strong></span></td><td><p className="employees-profile-text" title={PREDEFINED_PROFILE_DESCRIPTIONS[role]}>{PREDEFINED_PROFILE_DESCRIPTIONS[role]}</p></td></tr>)}</tbody></table></div>
    </section>
    {veterinaryPresets}
    {showCustom && <section className="employees-profiles__section" aria-labelledby="custom-profiles-title">
      <header className="employees-panel-header"><div><h2 id="custom-profiles-title" className="erp-panel-title">Perfiles personalizados</h2><p className="erp-secondary-text">Crea perfiles propios y asígnalos igual que los del sistema.</p></div>{canManage && <Button type="button" icon={ShieldCheck} onClick={onCreate}>Crear perfil</Button>}</header>
      {profiles.length > 0
        ? <div className="erp-table-region"><table className="erp-table employees-table employees-profiles-table"><thead><tr><th>Perfil</th><th>Qué puede ver</th>{canManage && <th className="clients-actions-column">Acciones</th>}</tr></thead><tbody>{profiles.map((profile) => {
          const modules = profile.modulos.filter((moduleId) => availableModules.includes(moduleId))
            .map((moduleId) => BUSINESS_MODULE_LABELS[moduleId]).join(", ") || "Sin módulos disponibles";
          return <tr key={profile.id}><td><strong className="employees-person__name">{profile.nombre}</strong>{profile.descripcion && <span className="employees-person__email employees-profile-text" title={profile.descripcion}>{profile.descripcion}</span>}</td><td><p className="employees-profile-text" title={modules}>{modules}</p></td>{canManage && <td className="clients-actions-column"><ProfileRowActions profile={profile} onEdit={onEdit} onDelete={onDelete} /></td>}</tr>;
        })}</tbody></table></div>
        : <p className="employees-profile-empty">Aún no hay perfiles personalizados.{canManage ? " Usa «Crear perfil» para agregar el primero." : ""}</p>}
    </section>}
  </section>;
}

export default function EmployeesPage({businessId, role, currentUserUid = "", enabledModules, businessVerified}) {
  const emailRef = useRef(null);
  const profileNameRef = useRef(null);
  const dataLoadId = useRef(0);
  const [tab, setTab] = useState("employees");
  const [members, setMembers] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [veterinaryProfileIds, setVeterinaryProfileIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [veterinaryProfilesError, setVeterinaryProfilesError] = useState(false);
  const [feedback, setFeedback] = useState({text: "", error: false});
  const [addOpen, setAddOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [newSelection, setNewSelection] = useState("role:TECNICO");
  const [emailError, setEmailError] = useState("");
  const [adding, setAdding] = useState(false);
  const [processingUid, setProcessingUid] = useState("");
  const [invitations, setInvitations] = useState([]);
  const [invitationsStatus, setInvitationsStatus] = useState("loading");
  const [invitationBusyId, setInvitationBusyId] = useState("");
  const inviteRequestRef = useRef({key: "", id: ""});
  const [profileOpen, setProfileOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState(null);
  const [profileForm, setProfileForm] = useState({nombre: "", descripcion: "", modulos: []});
  const [profileError, setProfileError] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [creatingPreset, setCreatingPreset] = useState(false);
  // Desactivar un acceso y eliminar un perfil piden confirmación con un diálogo de la app (sin confirm() nativo).
  const [pendingAction, setPendingAction] = useState(null);
  const [confirmingAction, setConfirmingAction] = useState(false);
  const canRead = canReadBusinessMembers(role);
  const canManage = canManageBusinessMembers(role);
  const veterinaryProfilesEnabled = Boolean(businessVerified && enabledModules?.includes("veterinaria"));
  const canPrepareVeterinaryProfiles = canManage && veterinaryProfilesEnabled;
  const veterinaryProfiles = veterinaryProfilesEnabled
    ? profiles.filter((profile) => veterinaryProfileIds.includes(profile.id) ||
      (veterinaryProfilesError && isReadyVeterinaryProfile(profile)))
    : [];
  const customProfiles = profiles.filter((profile) =>
    !isGeneratedVeterinaryProfile(profile) && !veterinaryProfiles.some((item) => item.id === profile.id)
  );
  const assignableCustomProfiles = customProfiles.filter((profile) =>
    veterinaryProfilesEnabled || !profile.modulos.every((moduleId) => VETERINARY_ONLY_MODULES.includes(moduleId))
  );
  const availableModules = getEmployeeProfileModules(enabledModules);
  const selectedModules = profileForm.modulos.filter((moduleId) => availableModules.includes(moduleId));

  const loadData = useCallback(async () => {
    const requestId = ++dataLoadId.current;
    if (!businessId || !canRead) { setMembers([]); setProfiles([]); setLoading(false); return; }
    setLoading(true); setLoadError(""); setVeterinaryProfilesError(false);
    const loadProfiles = async () => {
      let preparedIds = [];
      let preparationFailed = false;
      if (canPrepareVeterinaryProfiles) {
        try {
          const prepared = await prepararPerfilesVeterinaria(businessId);
          preparedIds = prepared.map((item) => item.id);
        } catch {
          preparationFailed = true;
        }
      }
      return {profiles: await listarPerfilesEmpleados(businessId), preparedIds, preparationFailed};
    };
    const [nextMembers, nextProfiles] = await Promise.allSettled([listarMiembrosNegocio(businessId), loadProfiles()]);
    if (requestId !== dataLoadId.current) return;
    if (nextMembers.status === "fulfilled") setMembers(nextMembers.value);
    if (nextProfiles.status === "fulfilled") {
      const {profiles, preparedIds, preparationFailed} = nextProfiles.value;
      setProfiles(profiles);
      setVeterinaryProfilesError(preparationFailed);
      if (!preparationFailed) setVeterinaryProfileIds(preparedIds);
    }
    const failed = [nextMembers, nextProfiles].find((result) => result.status === "rejected");
    if (failed) setLoadError(cleanError(failed.reason, "No pudimos cargar empleados y perfiles."));
    setLoading(false);
  }, [businessId, canRead, canPrepareVeterinaryProfiles]);
  useEffect(() => { loadData(); }, [loadData]);

  // Las invitaciones se cargan aparte: si fallan, la tabla de miembros no se ve afectada.
  const loadInvitations = useCallback(async ({silent = false} = {}) => {
    if (!businessId || !canManage) { setInvitations([]); return; }
    if (!silent) setInvitationsStatus("loading");
    try {
      setInvitations(await listarInvitacionesNegocio(businessId));
      setInvitationsStatus("ready");
    } catch { setInvitationsStatus("error"); }
  }, [businessId, canManage]);
  useEffect(() => { loadInvitations(); }, [loadInvitations]);

  // Un reintento del mismo envío reutiliza el requestId; un envío distinto genera otro.
  const sendInvitation = async ({correo, rol, profileId}) => {
    const key = [normalizeBusinessMemberEmail(correo), rol, profileId].join("|");
    if (inviteRequestRef.current.key !== key) inviteRequestRef.current = {key, id: createRequestId()};
    await invitarMiembroNegocio(businessId, {correo, rol, profileId, requestId: inviteRequestRef.current.id});
    inviteRequestRef.current = {key: "", id: ""};
  };

  const inviteMember = async (event) => {
    event.preventDefault();
    if (loading) return;
    if (!isValidBusinessMemberEmail(email)) { setEmailError("Ingresa un correo válido."); return; }
    const selected = decodeSelection(newSelection);
    setAdding(true); setEmailError("");
    try {
      await sendInvitation({correo: email, ...selected});
      setAddOpen(false); setFeedback({text: INVITATION_SENT_MESSAGE, error: false}); await loadInvitations({silent: true});
    } catch (error) { setEmailError(cleanError(error, "No pudimos enviar la invitación.")); }
    finally { setAdding(false); }
  };

  const revokeInvitation = async (invitation) => {
    setInvitationBusyId(invitation.id);
    try {
      await revocarInvitacionNegocio(businessId, invitation.id);
      setFeedback({text: "Invitación revocada.", error: false}); await loadInvitations({silent: true});
    } catch (error) { setFeedback({text: cleanError(error, "No pudimos revocar la invitación."), error: true}); }
    finally { setInvitationBusyId(""); }
  };

  const reinvite = async (invitation) => {
    setInvitationBusyId(invitation.id);
    try {
      await sendInvitation({correo: invitation.correo, rol: invitation.rol, profileId: invitation.profileId});
      setFeedback({text: INVITATION_SENT_MESSAGE, error: false}); await loadInvitations({silent: true});
    } catch (error) { setFeedback({text: cleanError(error, "No pudimos enviar la invitación."), error: true}); }
    finally { setInvitationBusyId(""); }
  };

  const updateMember = async (member, patch, text) => {
    setProcessingUid(member.uid);
    try {
      await actualizarMembresiaNegocio(businessId, member.uid, {rol: patch.rol || member.rol, profileId: Object.hasOwn(patch, "profileId") ? patch.profileId : member.profileId, estado: patch.estado || member.estado});
      setFeedback({text, error: false}); await loadData();
    } catch (error) { setFeedback({text: cleanError(error, "No pudimos actualizar el acceso."), error: true}); }
    finally { setProcessingUid(""); }
  };

  const changeProfile = (member, value) => {
    const selected = decodeSelection(value);
    const label = selected.profileId ? profiles.find((item) => item.id === selected.profileId)?.nombre : BUSINESS_MEMBER_ROLE_LABELS[selected.rol];
    updateMember(member, selected, `${memberName(member)} ahora tiene el perfil ${label}.`);
  };
  const changeStatus = (member) => {
    const estado = member.estado === "activo" ? "inactivo" : "activo";
    if (estado === "inactivo") { setPendingAction({type: "deactivate", member}); return; }
    applyStatusChange(member, estado);
  };
  const applyStatusChange = (member, estado) =>
    updateMember(member, {estado}, estado === "activo" ? `${memberName(member)} recuperó el acceso.` : `${memberName(member)} quedó sin acceso.`);

  const openProfile = (profile = null) => {
    setEditingProfile(profile); setProfileError("");
    setProfileForm(profile ? {nombre: profile.nombre, descripcion: profile.descripcion || "", modulos: [...profile.modulos]} : {nombre: "", descripcion: "", modulos: []});
    setProfileOpen(true);
  };
  const saveProfile = async (event) => {
    event.preventDefault();
    // Editar un perfil no revoca módulos que ya estaban configurados y se deshabilitaron para el negocio.
    const hiddenModules = editingProfile?.modulos.filter((moduleId) => !availableModules.includes(moduleId)) ?? [];
    const modulos = [...selectedModules, ...hiddenModules];
    if (!profileForm.nombre.trim() || !modulos.length) { setProfileError("Ingresa un nombre y selecciona al menos un módulo."); return; }
    const input = {nombre: profileForm.nombre.trim(), descripcion: profileForm.descripcion.trim(), modulos};
    setSavingProfile(true); setProfileError("");
    try {
      if (editingProfile) await actualizarPerfilEmpleado(businessId, editingProfile.id, input); else await crearPerfilEmpleado(businessId, input);
      setProfileOpen(false); setFeedback({text: editingProfile ? "Perfil actualizado." : "Perfil creado.", error: false}); await loadData();
    } catch (error) { setProfileError(cleanError(error, "No pudimos guardar el perfil.")); }
    finally { setSavingProfile(false); }
  };
  const deleteProfile = (profile) => setPendingAction({type: "deleteProfile", profile});
  const runDeleteProfile = async (profile) => {
    try { await eliminarPerfilEmpleado(businessId, profile.id); setFeedback({text: "Perfil eliminado.", error: false}); await loadData(); }
    catch (error) { setFeedback({text: cleanError(error, "No pudimos eliminar el perfil."), error: true}); }
  };
  const closePendingAction = () => { if (!confirmingAction) setPendingAction(null); };
  const confirmPendingAction = async () => {
    if (!pendingAction || confirmingAction) return;
    const action = pendingAction;
    setConfirmingAction(true);
    try {
      if (action.type === "deactivate") await applyStatusChange(action.member, "inactivo");
      else if (action.type === "deleteProfile") await runDeleteProfile(action.profile);
    } finally { setConfirmingAction(false); setPendingAction(null); }
  };
  const pendingIsDeactivate = pendingAction?.type === "deactivate";

  const addVeterinarianPreset = async () => {
    if (!canPrepareVeterinaryProfiles || creatingPreset || getEmployeePresetStatus(profiles, VETERINARIAN_PRESET) !== "disponible") return;
    setCreatingPreset(true);
    try {
      await crearPerfilEmpleado(businessId, VETERINARIAN_PRESET);
      setFeedback({text: "El perfil Veterinario quedó listo para asignar.", error: false});
      await loadData();
    } catch (error) {
      setFeedback({text: cleanError(error, "No pudimos agregar el perfil."), error: true});
      if (error?.code === "functions/already-exists") await loadData();
    } finally {
      setCreatingPreset(false);
    }
  };
  const profilePanel = loading
    ? <section className="erp-panel"><SkeletonRegion label="Cargando perfiles..."><SkeletonTable columns={2} rows={5} twoLine /></SkeletonRegion></section>
    : <ProfilesPanel profiles={customProfiles} availableModules={availableModules} canManage={canManage}
      loadFailed={Boolean(loadError)} onCreate={() => openProfile()} onEdit={openProfile} onDelete={deleteProfile}
      veterinaryPresets={canPrepareVeterinaryProfiles && !loadError
        ? <VeterinaryProfilesPanel profiles={profiles} veterinaryProfiles={veterinaryProfiles}
          creatingPreset={creatingPreset} onAdd={addVeterinarianPreset} onEdit={openProfile} onDelete={deleteProfile} />
        : null} />;

  if (!businessId || !canRead) return <section className="erp-page employees-page"><ModuleHeader description={MODULE.description} icon={MODULE.icon} title={MODULE.title} /><div className="erp-empty-state" role="alert">No tienes permisos para consultar empleados.</div></section>;
  return <section className="erp-page employees-page">
    <ModuleHeader
      actions={canManage && tab === "employees" ? <Button type="button" icon={UserPlus} disabled={loading} onClick={() => {setEmail(""); setEmailError(""); setNewSelection("role:TECNICO"); setAddOpen(true);}}>Invitar usuario</Button> : null}
      description={MODULE.description}
      icon={MODULE.icon}
      title={MODULE.title}
    />
    <div className="employees-tabs" role="tablist"><button type="button" role="tab" aria-selected={tab === "employees"} onClick={() => setTab("employees")}>Empleados</button><button type="button" role="tab" aria-selected={tab === "profiles"} onClick={() => setTab("profiles")}>Perfiles y permisos</button></div>
    {!canManage && <div className="employees-notice">Puedes consultar esta sección; la administración corresponde a propietarios y administradores.</div>}
    {feedback.text && <div className={`employees-message${feedback.error ? " employees-message--error" : ""}`} role={feedback.error ? "alert" : "status"}>{feedback.text}</div>}
    {loadError && <div className="employees-message employees-message--error"><span>{loadError}</span><Button type="button" variant="secondary" icon={RefreshCw} onClick={loadData}>Reintentar</Button></div>}
    {canPrepareVeterinaryProfiles && veterinaryProfilesError && !loadError && <div className="employees-message employees-message--error"><span>No pudimos preparar los perfiles de Veterinaria.</span><Button type="button" variant="secondary" icon={RefreshCw} onClick={loadData} disabled={loading}>Reintentar</Button></div>}
    {tab === "profiles" ? profilePanel : loading && members.length === 0 ? <section className="erp-panel"><SkeletonRegion label="Cargando empleados y perfiles..."><SkeletonTable columns={canManage ? 5 : 4} /></SkeletonRegion></section> : loadError && members.length === 0 ? null : <section className="erp-panel"><header className="employees-panel-header"><div><h2 className="erp-panel-title">Usuarios con acceso</h2><p className="erp-secondary-text">Perfiles asignados en esta empresa.</p></div>{!loadError && <span className="employees-count">{members.length} {members.length === 1 ? "persona" : "personas"}</span>}</header><div className="erp-table-region"><table className="erp-table employees-table"><thead><tr><th>Nombre</th><th>Perfil</th><th>Estado</th><th>Incorporación</th>{canManage && <th>Acciones</th>}</tr></thead><tbody>{members.map((member) => <tr key={member.uid}><td><strong className="employees-person__name">{memberName(member)}</strong>{memberEmailLine(member) && <span className="employees-person__email">{memberEmailLine(member)}</span>}</td><td><StatusBadge variant={member.rol === "OWNER" ? "warning" : "neutral"}>{profileLabel(member)}</StatusBadge></td><td><StatusBadge variant={member.estado === "activo" ? "success" : "neutral"}>{BUSINESS_MEMBER_STATUS_LABELS[member.estado]}</StatusBadge></td><td>{member.fechaIncorporacion ? new Date(member.fechaIncorporacion).toLocaleDateString("es-CL") : "—"}</td>{canManage && <td><MemberActions member={member} profiles={assignableCustomProfiles} veterinaryProfiles={veterinaryProfiles} actorRole={role} currentUserUid={currentUserUid} loading={loading} busy={processingUid === member.uid} onProfile={changeProfile} onStatus={changeStatus} /></td>}</tr>)}</tbody></table></div></section>}
    {canManage && tab === "employees" && <TeamInvitationsPanel status={invitationsStatus} groups={groupBusinessInvitations(invitations.map((item) => adaptBusinessInvitation(item, profiles)))} busyId={invitationBusyId} onRevoke={revokeInvitation} onReinvite={reinvite} onRetry={loadInvitations} />}
    <ResponsiveDialog open={Boolean(pendingAction)} onClose={closePendingAction} size="small" eyebrow={pendingIsDeactivate ? "Empleados" : "Perfiles y permisos"} title={pendingIsDeactivate ? "Desactivar acceso" : "Eliminar perfil"} description={pendingIsDeactivate ? `¿Desactivar el acceso de ${pendingAction ? memberName(pendingAction.member) : ""}?` : `¿Eliminar el perfil ${pendingAction?.profile?.nombre ?? ""}?`} footer={<><Button type="button" variant="secondary" disabled={confirmingAction} onClick={closePendingAction}>Cancelar</Button><Button type="button" variant="danger" loading={confirmingAction} onClick={confirmPendingAction}>{confirmingAction ? "Procesando..." : pendingIsDeactivate ? "Desactivar acceso" : "Eliminar perfil"}</Button></>} />
    <ResponsiveDialog open={addOpen} onClose={() => {if (!adding) setAddOpen(false);}} title="Invitar usuario" eyebrow="Empleados" description="La persona recibe la invitación y decide si la acepta." size="small" initialFocusRef={emailRef} footer={<><Button type="button" variant="secondary" disabled={adding} onClick={() => setAddOpen(false)}>Cancelar</Button><Button type="submit" form="employee-add-form" disabled={loading} loading={adding}>{adding ? "Enviando..." : "Enviar invitación"}</Button></>}><form id="employee-add-form" className="employees-add-form" onSubmit={inviteMember}><label className="erp-field"><span className="erp-field__label">Correo de acceso</span><input ref={emailRef} className="erp-control" type="email" value={email} onChange={(event) => {setEmail(event.target.value); setEmailError("");}} placeholder="persona@empresa.cl" /></label><label className="erp-field"><span className="erp-field__label">Perfil</span><select className="erp-control" value={newSelection} onChange={(event) => setNewSelection(event.target.value)}><ProfileOptions profiles={assignableCustomProfiles} veterinaryProfiles={veterinaryProfiles} actorRole={role} /></select></label>{emailError && <p className="employees-form-error" role="alert">{emailError}</p>}</form></ResponsiveDialog>
    <ResponsiveDialog open={profileOpen} onClose={() => {if (!savingProfile) setProfileOpen(false);}} title={editingProfile ? "Editar perfil" : "Crear perfil"} eyebrow="Perfiles y permisos" description="Elige los módulos a los que tendrá acceso." size="medium" initialFocusRef={profileNameRef} footer={<><Button type="button" variant="secondary" disabled={savingProfile} onClick={() => setProfileOpen(false)}>Cancelar</Button><Button type="submit" form="employee-profile-form" loading={savingProfile}>{savingProfile ? "Guardando..." : "Guardar perfil"}</Button></>}>
      <form id="employee-profile-form" className="employees-add-form" onSubmit={saveProfile}>
        <label className="erp-field"><span className="erp-field__label">Nombre</span><input ref={profileNameRef} className="erp-control" maxLength="80" placeholder="Ej. Coordinación comercial" value={profileForm.nombre} onChange={(event) => setProfileForm((current) => ({...current, nombre: event.target.value}))} /></label>
        <label className="erp-field"><span className="erp-field__label">Descripción</span><textarea className="erp-control" maxLength="300" rows="3" placeholder="Ej. Acceso para el equipo que prepara cotizaciones" value={profileForm.descripcion} onChange={(event) => setProfileForm((current) => ({...current, descripcion: event.target.value}))} /></label>
        <fieldset className="employees-modules">
          <legend>Acceso a módulos</legend>
          <div className="employees-modules-toolbar">
            <span><strong>{selectedModules.length}</strong> / {availableModules.length} seleccionados</span>
            <div><Button type="button" variant="secondary" disabled={selectedModules.length === availableModules.length} onClick={() => {setProfileForm((current) => ({...current, modulos: [...availableModules]})); setProfileError("");}}>Seleccionar todos</Button><Button type="button" variant="secondary" disabled={selectedModules.length === 0} onClick={() => setProfileForm((current) => ({...current, modulos: []}))}>Limpiar</Button></div>
          </div>
          <div className="employees-modules-grid">{groupedModules(availableModules).map((group) => <div key={group.id} className="employees-modules-group" role="group" aria-labelledby={`employees-modules-${group.id}`}>
            <p id={`employees-modules-${group.id}`} className="employees-modules-group__title">{group.label}</p>
            {group.modules.map((moduleId) => <label key={moduleId} className="ui-checkbox employees-module-option"><input className="ui-checkbox__input employees-module-option__input" type="checkbox" checked={profileForm.modulos.includes(moduleId)} onChange={(event) => {setProfileForm((current) => ({...current, modulos: event.target.checked ? [...current.modulos, moduleId] : current.modulos.filter((item) => item !== moduleId)})); setProfileError("");}} /><span className="ui-checkbox__label">{BUSINESS_MODULE_LABELS[moduleId]}</span></label>)}
          </div>)}</div>
        </fieldset>
        {profileError && <p className="employees-form-error" role="alert">{profileError}</p>}
      </form>
    </ResponsiveDialog>
  </section>;
}
