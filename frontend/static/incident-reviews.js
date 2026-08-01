let reviews = [];



async function load(){


    if(!API.requireAuth())
        return;



    await SiteHeader.mount({
        active:"incident-reviews"
    });



    try {


        reviews = await API.get(
            "/api/incident-reviews"
        );


        wireSearch();


        render();



    }
    catch(err){


        document.getElementById("rows").innerHTML =

        `
        <tr>
            <td colspan="4">
                Cannot load incident reviews:
                ${UI.escapeHtml(err.message)}
            </td>
        </tr>
        `;


    }


}





function statusClass(status){


    if(status === "Completed")

        return "status-completed";



    if(status === "Pending")

        return "status-pending";



    return "";

}







function render(){


    const keyword =

    (
        document.getElementById("search")?.value
        ||
        ""
    )
    .toLowerCase();




    const filtered = reviews.filter(r=>{


        if(!keyword)

            return true;



        return (

            (r.Reviewer || "")

            .toLowerCase()

            .includes(keyword)

            ||

            (r.Comments || "")

            .toLowerCase()

            .includes(keyword)

        );


    });







    const subtitle =

    document.getElementById("subtitle");



    if(subtitle){


        const pending = filtered.filter(r=>

            r.ReviewStatus === "Pending"

        ).length;



        subtitle.textContent =

        `${pending} pending review`;

    }







    document.getElementById("rows").innerHTML =



    filtered.length ?



    filtered.map(r=>`


        <tr>


            <td>

                ${UI.escapeHtml(

                    getDriverName(r)

                )}

            </td>




            <td>

                ${UI.escapeHtml(

                    getEventName(r)

                )}

            </td>




            <td>

                ${UI.escapeHtml(

                    r.ReviewDate || "-"

                )}

            </td>




            <td>


                <span class="status-badge ${statusClass(r.ReviewStatus)}">


                    ${UI.escapeHtml(

                        r.ReviewStatus || "-"

                    )}


                </span>



            </td>



        </tr>


    `)


    .join("")



    :



    `

    <tr>

        <td colspan="4">

            No incident reviews found.

        </td>

    </tr>

    `;


}








/*
    Hiện backend chỉ trả:
    SafetyEventId

    Nếu sau này backend join thêm
    driver/event thì sửa ở đây
*/

function getDriverName(review){


    const mock = {


        1:"Pham Duc Thang",

        2:"Le Van Cuong",

        3:"Tran Thi Binh"


    };



    return mock[review.SafetyEventId]
    ||
    "Unknown Driver";


}






function getEventName(review){



    const mock = {


        1:"Collision, critical",

        2:"Speeding",

        3:"Speeding"


    };



    return mock[review.SafetyEventId]
    ||
    "Safety event";


}







function wireSearch(){


    const search =

    document.getElementById("search");



    if(search){


        search.addEventListener(
            "input",
            render
        );


    }


}







load();