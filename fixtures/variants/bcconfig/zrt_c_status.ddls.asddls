@EndUserText.label: 'Maintain Travel Status Code'
@AccessControl.authorizationCheck: #NOT_REQUIRED
@Metadata.allowExtensions: true
define view entity ZRT_C_Status
  as projection on ZRT_I_Status
{
  key StatusCode,
      Description,
      Criticality,
      LastChangedAt,
      LocalLastChangedAt,
      SingletonID,
      _StatusAll : redirected to parent ZRT_C_Status_S
}
