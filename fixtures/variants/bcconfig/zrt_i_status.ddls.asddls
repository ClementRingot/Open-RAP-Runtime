@EndUserText.label: 'Travel Status Code'
@AccessControl.authorizationCheck: #NOT_REQUIRED
define view entity ZRT_I_Status
  as select from zrt_status
  association to parent ZRT_I_Status_S as _StatusAll on $projection.SingletonID = _StatusAll.SingletonID
  composition [0..*] of ZRT_I_StatusText as _StatusText
{
  key status_code           as StatusCode,
      description           as Description,
      criticality           as Criticality,
      @Semantics.systemDateTime.lastChangedAt: true
      last_changed_at       as LastChangedAt,
      @Semantics.systemDateTime.localInstanceLastChangedAt: true
      local_last_changed_at as LocalLastChangedAt,
      1                     as SingletonID,
      _StatusAll,
      _StatusText
}
