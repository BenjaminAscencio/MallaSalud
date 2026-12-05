import { NextResponse } from "next/server";
import prisma from "@/backend/core/prisma";
import {
  CanalOrigen,
  Especialidad,
  EstadoBloque,
  EstadoCita,
  RolUsuario,
} from "@prisma/client";
import { hashPassword } from "@/backend/core/password";
import { ensurePartialUniqueCitaIndex } from "@/backend/core/ensureDbIndexes";
import { clearIvrSessions } from "@/backend/ivr/voiceAgent";

/**
 * POST /api/demo/preparar
 * Reinicia la base de datos en un estado limpio para la Demo Guiada (4 actos):
 * - Conserva/asegura cuentas RBAC, boxes, profesionales y pacientes de prueba.
 * - Deja todas las agendas regulares de hoy vacías para crear en vivo en el Acto 1.
 * - Crea 1 agenda mínima de apertura (07:20–07:40) en Box 101 con 1 cita precargada (MS-NSP001)
 *   para demostrar No Asistió (NSP) en el Acto 4 sin interferir con el horario 08:00–17:00.
 */
export async function POST() {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.registroSms.deleteMany();
      await tx.cita.deleteMany();
      await tx.bloqueHorario.deleteMany();
      await tx.agendaMedica.deleteMany();
    });

    await ensurePartialUniqueCitaIndex(prisma);

    // 1. Asegurar Boxes clínicos
    const boxesDef = [
      { numero: "Box 101 - Medicina", especialidad: Especialidad.MEDICINA_GENERAL },
      { numero: "Box 102 - Medicina", especialidad: Especialidad.MEDICINA_GENERAL },
      { numero: "Box 201 - Dental", especialidad: Especialidad.DENTAL },
      { numero: "Box 301 - Matronería", especialidad: Especialidad.MATRONERIA },
    ];

    let box101 = await prisma.box.findFirst({
      where: { numero: "Box 101 - Medicina" },
    });

    for (const b of boxesDef) {
      const existing = await prisma.box.findFirst({
        where: { numero: b.numero },
      });
      if (!existing) {
        const created = await prisma.box.create({
          data: { ...b, activo: true },
        });
        if (b.numero === "Box 101 - Medicina") box101 = created;
      } else if (!existing.activo) {
        await prisma.box.update({
          where: { id: existing.id },
          data: { activo: true },
        });
      }
    }

    if (!box101) {
      box101 = await prisma.box.findFirstOrThrow({
        where: { especialidad: Especialidad.MEDICINA_GENERAL, activo: true },
      });
    }

    // 2. Asegurar Profesionales
    const profesionalesDef = [
      {
        rut: "14258369-0",
        nombres: "Carlos",
        apellidos: "Muñoz Valenzuela",
        especialidad: Especialidad.MEDICINA_GENERAL,
        email: "carlos.munoz@cesfam.cl",
      },
      {
        rut: "16789456-9",
        nombres: "Valentina",
        apellidos: "Silva Osorio",
        especialidad: Especialidad.MEDICINA_GENERAL,
        email: "valentina.silva@cesfam.cl",
      },
      {
        rut: "15321654-1",
        nombres: "Roberto",
        apellidos: "Cárdenas Pinto",
        especialidad: Especialidad.DENTAL,
        email: "roberto.cardenas@cesfam.cl",
      },
      {
        rut: "17896321-K",
        nombres: "Camila",
        apellidos: "Fuentes Rivas",
        especialidad: Especialidad.MATRONERIA,
        email: "camila.fuentes@cesfam.cl",
      },
    ];

    const passSomeHash = hashPassword("Some2026!");
    const passDocHash = hashPassword("Doctor2026!");

    let drCarlos = await prisma.profesional.findUnique({
      where: { rut: "14258369-0" },
    });

    for (const p of profesionalesDef) {
      const prof = await prisma.profesional.upsert({
        where: { rut: p.rut },
        update: {
          nombres: p.nombres,
          apellidos: p.apellidos,
          especialidad: p.especialidad,
          activo: true,
        },
        create: {
          rut: p.rut,
          nombres: p.nombres,
          apellidos: p.apellidos,
          especialidad: p.especialidad,
          activo: true,
        },
      });
      if (p.rut === "14258369-0") drCarlos = prof;

      await prisma.usuarioSistema.upsert({
        where: { email: p.email },
        update: {
          rut: p.rut,
          password_hash: passDocHash,
          nombre_completo: `${p.nombres} ${p.apellidos}`,
          rol: RolUsuario.PROFESIONAL,
          profesional_id: prof.id,
          activo: true,
        },
        create: {
          rut: p.rut,
          email: p.email,
          password_hash: passDocHash,
          nombre_completo: `${p.nombres} ${p.apellidos}`,
          rol: RolUsuario.PROFESIONAL,
          profesional_id: prof.id,
          activo: true,
        },
      });
    }

    await prisma.usuarioSistema.upsert({
      where: { email: "some@cesfam.cl" },
      update: {
        rut: "13648291-2",
        password_hash: passSomeHash,
        nombre_completo: "Coordinación SOME CESFAM",
        rol: RolUsuario.SOME,
        activo: true,
      },
      create: {
        rut: "13648291-2",
        email: "some@cesfam.cl",
        password_hash: passSomeHash,
        nombre_completo: "Coordinación SOME CESFAM",
        rol: RolUsuario.SOME,
        activo: true,
      },
    });

    if (!drCarlos) {
      throw new Error("No se pudo inicializar el profesional Dr. Carlos Muñoz.");
    }

    // 3. Asegurar Pacientes clave con contadores limpios para la demo
    const pacientesDef = [
      {
        rut: "5842319-K",
        nombres: "Elena Rosa",
        apellidos: "Valenzuela Castro",
        fecha_nacimiento: new Date("1951-03-20T00:00:00Z"),
        telefono: "+56973218940",
        estado_inscripcion: true,
        contador_inasistencias: 0,
      },
      {
        rut: "21758467-1",
        nombres: "Ignacio Andrés",
        apellidos: "Morales Soto",
        fecha_nacimiento: new Date("2002-04-15T00:00:00Z"),
        telefono: "+56984127365",
        estado_inscripcion: true,
        contador_inasistencias: 0,
      },
      {
        rut: "16842915-0",
        nombres: "Matías Sebastián",
        apellidos: "Rojas Herrera",
        fecha_nacimiento: new Date("1988-08-10T00:00:00Z"),
        telefono: "+56965432198",
        estado_inscripcion: true,
        contador_inasistencias: 2,
      },
    ];

    let pacNsp: { id: string; rut: string } | null = null;
    for (const pac of pacientesDef) {
      const upserted = await prisma.paciente.upsert({
        where: { rut: pac.rut },
        update: {
          nombres: pac.nombres,
          apellidos: pac.apellidos,
          fecha_nacimiento: pac.fecha_nacimiento,
          telefono: pac.telefono,
          estado_inscripcion: pac.estado_inscripcion,
          contador_inasistencias: pac.contador_inasistencias,
        },
        create: pac,
      });
      if (pac.rut === "16842915-0") pacNsp = upserted;
    }

    // 4. Crear 1 agenda mínima de apertura (07:20–07:40) con cita precargada NSP para Acto 4
    const ahora = new Date();
    const fechaHoyNorm = new Date(
      ahora.getFullYear(),
      ahora.getMonth(),
      ahora.getDate(),
      0,
      0,
      0,
      0
    );
    const hIni = new Date(fechaHoyNorm);
    hIni.setHours(7, 20, 0, 0);
    const hFin = new Date(fechaHoyNorm);
    hFin.setHours(7, 40, 0, 0);

    if (pacNsp) {
      const agendaApertura = await prisma.agendaMedica.create({
        data: {
          profesional_id: drCarlos.id,
          box_id: box101.id,
          especialidad: Especialidad.MEDICINA_GENERAL,
          fecha: fechaHoyNorm,
          hora_inicio: "07:20",
          hora_fin: "07:40",
          duracion_bloque_min: 20,
          activa: true,
        },
      });

      const bloqueNsp = await prisma.bloqueHorario.create({
        data: {
          agenda_id: agendaApertura.id,
          hora_inicio: hIni,
          hora_fin: hFin,
          estado_bloque: EstadoBloque.RESERVADO,
          bloqueado_por_rut: pacNsp.rut,
          es_cuota_adulto_mayor: false,
        },
      });

      await prisma.cita.create({
        data: {
          codigo_reserva: "MS-NSP001",
          paciente_id: pacNsp.id,
          profesional_id: drCarlos.id,
          bloque_id: bloqueNsp.id,
          especialidad: Especialidad.MEDICINA_GENERAL,
          estado_cita: EstadoCita.AGENDADA,
          canal_origen: CanalOrigen.WEB,
          hora_atencion: hIni,
        },
      });
    }

    clearIvrSessions();

    return NextResponse.json(
      {
        ok: true,
        message: "Base de datos preparada para la Demo Guiada.",
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    console.error("Error en POST /api/demo/preparar:", error);
    return NextResponse.json(
      {
        ok: false,
        error: "No se pudo preparar la base de datos para la demo.",
      },
      { status: 500 }
    );
  }
}
