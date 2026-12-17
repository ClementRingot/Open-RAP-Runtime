@EndUserText.label: 'Maintain Travel Status Code Singleton'
@AccessControl.authorizationCheck: #NOT_REQUIRED
@Metadata.allowExtensions: true
@ObjectModel.semanticKey: [ 'SingletonID' ]
define root view entity ZRT_C_Status_S
  provider contract transactional_query
  as projection on ZRT_I_Status_S
{
  key SingletonID,
      LastChangedAtMax,
      _Status : redirected to composition child ZRT_C_Status
}
