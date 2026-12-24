"! <p class="shorttext synchronized">HTTP service of the travels</p>
CLASS zcl_rt_travel_hook DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC.

  PUBLIC SECTION.
    INTERFACES if_http_service_extension.

  PRIVATE SECTION.
    "! What the class reads of the request, one line for each value.
    METHODS echo
      IMPORTING request     TYPE REF TO if_web_http_request
      RETURNING VALUE(text) TYPE string.

    "! Changes the description of a travel; the HTTP status of the answer.
    METHODS describe
      IMPORTING uuid          TYPE sysuuid_x16
                description   TYPE string
      RETURNING VALUE(status) TYPE i.
ENDCLASS.



CLASS zcl_rt_travel_hook IMPLEMENTATION.
  METHOD if_http_service_extension~handle_request.
    DATA uuid TYPE sysuuid_x16.
    DATA status TYPE i.

    uuid = request->get_form_field( 'uuid' ).

    CASE request->get_header_field( '~path_info' ).
      WHEN '/echo'.
        response->set_content_type( 'text/plain' ).
        response->set_text( echo( request ) ).

      WHEN '/binary'.
        response->set_binary( request->get_binary( ) ).

      WHEN '/default'.
        response->set_text( '<p>Travels</p>' ).

      WHEN '/describe'.
        status = describe( uuid        = uuid
                           description = request->get_text( ) ).
        response->set_status( status ).

      WHEN '/twice'.
        " two LUWs in one request: the first one stays when the second one fails
        describe( uuid        = uuid
                  description = 'First' ).
        status = describe( uuid        = '00000000000000000000000000000001'
                           description = 'Second' ).
        response->set_status( i_code   = 200
                              i_reason = 'Done' ).
        response->set_header_field( i_name  = 'x-second'
                                    i_value = |{ status }| ).

      WHEN '/uncommitted'.
        MODIFY ENTITIES OF zrt_r_travel
          ENTITY Travel
            UPDATE FIELDS ( Description )
            WITH VALUE #( ( TravelUUID = uuid Description = 'Uncommitted' ) ).
        response->set_status( 204 ).

      WHEN '/crash'.
        describe( uuid        = uuid
                  description = 'Before the crash' ).
        MODIFY ENTITIES OF zrt_r_travel
          ENTITY Travel
            UPDATE FIELDS ( Description )
            WITH VALUE #( ( TravelUUID = uuid Description = 'After the crash' ) ).
        status = 1 / ( status - status ).

      WHEN OTHERS.
        response->set_status( i_code   = 404
                              i_reason = 'Not Found' ).
    ENDCASE.
  ENDMETHOD.

  METHOD echo.
    text = |method={ request->get_method( ) }\n| &&
           |user={ cl_abap_context_info=>get_user_technical_name( ) }\n| &&
           |request_method={ request->get_header_field( '~request_method' ) }\n| &&
           |request_uri={ request->get_header_field( '~request_uri' ) }\n| &&
           |path={ request->get_header_field( '~path' ) }\n| &&
           |path_info={ request->get_header_field( '~path_info' ) }\n| &&
           |script_name={ request->get_header_field( '~script_name' ) }\n| &&
           |query_string={ request->get_header_field( '~query_string' ) }\n| &&
           |signature={ request->get_header_field( 'X-Signature' ) }\n| &&
           |authorization={ request->get_header_field( 'authorization' ) }\n| &&
           |cookie={ request->get_header_field( 'cookie' ) }\n| &&
           |uuid={ request->get_form_field( 'uuid' ) }\n| &&
           |fields={ lines( request->get_form_fields( ) ) }\n| &&
           |text={ request->get_text( ) }|.
  ENDMETHOD.

  METHOD describe.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        UPDATE FIELDS ( Description )
        WITH VALUE #( ( TravelUUID = uuid Description = description ) )
      FAILED DATA(failed).
    IF failed-travel IS NOT INITIAL.
      ROLLBACK ENTITIES.
      status = SWITCH #( failed-travel[ 1 ]-%fail-cause
                         WHEN if_abap_behv=>cause-unauthorized THEN 403
                         WHEN if_abap_behv=>cause-not_found    THEN 404
                         ELSE 400 ).
      RETURN.
    ENDIF.

    COMMIT ENTITIES
      RESPONSE OF zrt_r_travel
      FAILED DATA(commit_failed).
    IF sy-subrc <> 0.
      ROLLBACK ENTITIES.
      status = 422.
      RETURN.
    ENDIF.
    status = 204.
  ENDMETHOD.
ENDCLASS.
