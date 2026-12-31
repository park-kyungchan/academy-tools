/** The units of the teacher delivery plan that harness/atomic_context.ts selects from: identity, order and targets. The plan itself
 * is a record of past work and stays outside this repository. */
export const teacherOntologyDeliveryPlan={
  systemRefactor:{
    revision:'2026-10-10-s6-r1',
    goal:'Complete the teacher-useful Ontology-driven application and its agent working context, not WebMCP registration or a passing source-only slice. Cover every requested business area with explicit disposition and actual consumer evidence.',
    priorities:[
      {id:'S0_teacher_safety',dependsOn:[],targets:['src/academy/application.ts','src/academy/server.ts','src/academy/records.ts','src/academy/postgresStore.ts','src/academy/web/client.ts','src/academy/web/clinicWorkView.ts','src/academy/web/teacherObservationEditor.ts']},
      {id:'S1_student_domain_sync',dependsOn:['S0_teacher_safety'],targets:['src/academy/refresh.ts','src/academy/nativeConnector.ts','src/academy/sourceBridge.ts','src/academy/postgresStore.ts','src/academy/main.ts','src/lms/academyHttpClient.ts']},
      {id:'S2_teacher_workflow_coverage',dependsOn:['S1_student_domain_sync'],targets:['src/academy/teacherWorkContext.ts','src/academy/classroomCyclePolicy.ts','src/academy/application.ts','src/academy/web','Existing exact src/lms adapters']},
      {id:'S3_live_human_agent_acceptance',dependsOn:['S0_teacher_safety','S1_student_domain_sync','S2_teacher_workflow_coverage'],targets:['src/academy/main.ts','src/academy/server.ts','src/academy/web/client.ts','src/academy/recovery.ts','Existing private teacher runtime and exact owned hostname']},
      {id:'S4_design_evaluation',dependsOn:['S0_teacher_safety'],targets:['src/academy/web/designLab.ts','src/academy/web/designLabCatalog.ts','src/academy/server.ts','src/academy/runtimeStatus.ts','harness/academy_service_status.ts']},
      {id:'S5_gang_a_architecture_adoption',dependsOn:['S4_design_evaluation'],targets:['src/academy/application.ts','src/academy/postgresStore.ts','src/academy/refresh.ts','src/academy/teacherWorkContext.ts','src/academy/web','src/academy/server.ts','tests/academy','tests/architecture']},
      {id:'S6_mathcrew_production_assurance',dependsOn:[],targets:['src/academy/web','tests/academy','tests/architecture','harness/academy_browser_rehearsal.ts','Existing approved mathCrew public artifact']},
    ],
  },
} as const;
