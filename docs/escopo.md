# Escopo do FLUXSUS

O FLUXSUS acompanha jornadas de cuidado dentro de um hospital. A aplicação organiza etapas, pendências e encaminhamentos para que o paciente e a equipe vejam a situação atual e o próximo passo.

| Perfil | Funcionalidades |
| --- | --- |
| Paciente | Consulta as próprias jornadas, acompanha o progresso e os encaminhamentos e recebe avisos dentro do aplicativo. |
| Profissional de saúde | Busca pacientes, cria jornadas, atualiza etapas, registra e resolve pendências e confirma o reúso de resultados sintéticos. Pode suspender, concluir e reabrir jornadas. |
| Secretariado | Registra encaminhamentos internos, atualiza a situação, justifica devoluções e reenvia solicitações. |
| Gestão | Consulta indicadores agregados de jornadas, encaminhamentos e pendências. |

As etapas podem depender de outras ou avançar em paralelo. A conclusão da jornada exige todas as etapas concluídas e a resolução de pendências impeditivas. O histórico registra quem alterou os dados e quando. A API recusa a gravação se outra sessão já tiver atualizado a mesma versão da jornada.

O ambiente de demonstração usa contas e dados sintéticos. A importação recebe um Bundle FHIR R4 com um `Patient` e uma `Observation`. O profissional confirma separadamente a associação do resultado à etapa.

Para executar e testar a aplicação, siga as instruções no [README](../README.md). O [roteiro de encaminhamentos](cenarios-encaminhamentos.md) cobre o fluxo compartilhado entre Secretariado, profissional e paciente.
